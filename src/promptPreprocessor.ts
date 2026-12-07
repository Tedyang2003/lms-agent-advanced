import {
    type ChatMessage,
    type PromptPreprocessorController,
} from "@lmstudio/sdk";
import { structuredDataRegistry, docFileRegistry } from "./tools/shared/fileRegistry";
import { adaptFromPreprocessor } from "./utils/shared/pluginCtl";
import { configSchematics } from "./config";
import { makeDocPreview } from "./utils/docs/retrieval/filePreview";
import { makeStructuredDataPreview } from "./utils/structuredData/structuredDataPreview";
import { buildDocsAttachedTag, buildStructuredDataAttachedTag, buildAvailableFilesReminder } from "./prompts/promptPreprocessor";


// Check for files registered as Structured Data
const TABULAR_EXTENSIONS = [".xlsx", ".xls", ".xlsm", ".csv", ".json"];
const isStructuredDataFile = (f: { name: string }) =>
    TABULAR_EXTENSIONS.some(ext => f.name.toLowerCase().endsWith(ext));


// Main Preprocess Code
export async function preprocess(ctl: PromptPreprocessorController, userMessage: ChatMessage) {
    
    // Get original User text and current directory
    const originalUserText = userMessage.getText();
    const workingDir = ctl.getWorkingDirectory();

    // Get new files sent, without images,
    // split them between structured and unstructured files
    const newFiles = userMessage.getFiles(ctl.client).filter(f => f.type !== "image");
    const newStructuredFiles = newFiles.filter(isStructuredDataFile);
    const newDocFiles = newFiles.filter(f => !isStructuredDataFile(f));


    // Get all files from current history, 
    // split them between structured and unstructured files
    const history = await ctl.pullHistory();
    const historyFiles = history.getAllFiles(ctl.client).filter(f => f.type !== "image");
    const historyStructuredFiles = historyFiles.filter(isStructuredDataFile);
    const historyDocFiles = historyFiles.filter(f => !isStructuredDataFile(f));

    // Register all files in the appropriate registry, keyed by working directory.
    // getWorkingDirectory() is scoped to "the current prediction," not the conversation —
    // LM Studio can hand out a fresh one on a turn that processes a new attachment, and tools
    // only see this turn's key. So the registry for THIS key is re-synced from the real chat
    // history on every turn, instead of trusting a possibly-stale previous key.
    for (const f of [...historyStructuredFiles, ...newStructuredFiles]) structuredDataRegistry.register(workingDir, f);
    for (const f of [...historyDocFiles, ...newDocFiles]) docFileRegistry.register(workingDir, f);

    // Get all files for each registry
    const allStructuredFiles = structuredDataRegistry.getAll(workingDir);
    const allDocFiles = docFileRegistry.getAll(workingDir);

    // If there are no files, simply return the original user message
    if (allStructuredFiles.length === 0 && allDocFiles.length === 0) return userMessage;


    const adapted = adaptFromPreprocessor(ctl, configSchematics);

    // These are tag reminders for the model to remember what files there are
    const tags: string[] = [];

    
    // If there are new document files, generate a preview for each and add to the tags.
    // The full preview + "use this tool" guidance is for NEW files only: repeating it every turn
    // made the main model fixate on "check the docs" for unrelated questions, then wrongly report
    // "no info" when a search on them came up empty.
    if (newDocFiles.length > 0) {
        const docLines = await Promise.all(
            newDocFiles.map(async f => `- ${f.name}: ${await makeDocPreview(f, adapted)}`)
        );
        tags.push(buildDocsAttachedTag(docLines));
    }

    // If there are new structured data files, generate a preview for each and add to the tags
    if (newStructuredFiles.length > 0) {
        const structuredLines = await Promise.all(
            newStructuredFiles.map(async f => `- ${f.name}: ${await makeStructuredDataPreview(f)}`)
        );
        tags.push(buildStructuredDataAttachedTag(structuredLines));
    }

    // Add a short reminder for all available files on EVERY turn, so the model can still reach an
    // old file many turns later without remembering its full preview. It is deliberately terse and
    // says to ignore it when irrelevant, so it doesn't bring back the fixation problem above.
    const allNames = [...allStructuredFiles, ...allDocFiles].map(f => f.name);
    tags.push(buildAvailableFilesReminder(allNames));

    // Prepend the tags to the original user message, separated by two newlines
    userMessage.replaceText(tags.join("\n\n") + `\n\n${originalUserText}`);
    return userMessage;
}
