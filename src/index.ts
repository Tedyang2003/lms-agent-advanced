import { type PluginContext, type ToolsProviderController, type Tool } from "@lmstudio/sdk";
import { configSchematics } from "./config";
import { preprocess } from "./promptPreprocessor";
import { buildStructuredDataQueryTool } from "./tools/structuredData/buildStructuredDataQueryTool";
import { buildDocQueryTool } from "./tools/docs/buildDocQueryTool";
import { buildListAttachedFilesTool } from "./tools/shared/buildListAttachedFilesTool";
import { buildDatetimeTool } from "./tools/shared/buildDatetimeTool";
import { closeAllDatabases } from "./utils/structuredData/loadStructuredData";
import { ENABLE_STRUCTURED_DATA, ENABLE_DOCS, ENABLE_LIST, ENABLE_DATETIME } from "./constants";

// Cached DuckDB connections hold native handles that can keep this process
// alive past a normal exit request. If the process doesn't die on its own
// promptly, LM Studio falls back to a forced OS-level kill that shells out
// via cmd.exe — which fails outright in locked-down environments (e.g.
// AppLocker blocking cmd.exe). Closing everything and exiting on our own as
// soon as a shutdown signal arrives avoids ever needing that fallback.
let shuttingDown = false;
function registerShutdownHandlers() {
    const shutdown = async () => {
        if (shuttingDown) return;
        shuttingDown = true;
        try {
            await closeAllDatabases();
        } finally {
            process.exit(0);
        }
    };
    for (const signal of ["SIGTERM", "SIGINT", "SIGBREAK", "SIGHUP"] as const) {
        process.on(signal, shutdown);
    }
}


// Main Code declaration for plugin initialization
export async function main(context: PluginContext) {
    
    // Register shutdown handler for proper clean up calls
    registerShutdownHandlers();
    
    // Register config schema for user toggling
    context.withConfigSchematics(configSchematics);

    // Register prompt preprocessor. It only registers files and announces them with a short
    // tag — no eager content injection, no consumeFiles. File content is fully tool-driven.
    context.withPromptPreprocessor(preprocess);

    // Register tools for agents to use. This includes
    // Structured data subagent (Excels/JSONs/CSVs)
    // Unstructured data subagent (PDFs/Word/PPTX/OneNote)
    // List attached files tool (lists all files in the current context)
    // Datetime tool (returns current date and time)
    // The model decides whether to call each tool; they are not forced every turn. Each tool
    // looks up its own registry (keyed by working directory), independent of history state.
    context.withToolsProvider(async (ctl: ToolsProviderController) => {
        const tools: Tool[] = [];
        if (ENABLE_STRUCTURED_DATA) tools.push(buildStructuredDataQueryTool(ctl));
        if (ENABLE_DOCS) tools.push(buildDocQueryTool(ctl));
        if (ENABLE_LIST) tools.push(buildListAttachedFilesTool(ctl));
        if (ENABLE_DATETIME) tools.push(buildDatetimeTool());
        return tools;
    });
}