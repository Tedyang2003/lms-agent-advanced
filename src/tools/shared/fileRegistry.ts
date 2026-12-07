import type { FileHandle } from "@lmstudio/sdk";
import { FILE_REGISTRY_MAX_CONVERSATIONS } from "../../constants";



// File Registry interface to manage files and conversations.
// Structured-data and doc files each get their own store so a data file and a document can share
// a fileName without colliding, but both share ONE eviction budget (FILE_REGISTRY_MAX_CONVERSATIONS
// in total, not per kind — per kind would silently allow double the intended memory use).
export interface FileRegistry {
    register(conversationKey: string, file: FileHandle): void;
    lookup(conversationKey: string, fileName: string): FileHandle | undefined;
    getAll(conversationKey: string): FileHandle[];
    getCapacity(): { used: number; max: number };
}

// Seperate Internal storage for structured and unstructured data keyed by conversation key
const structuredDataStore = new Map<string, Map<string, FileHandle>>();
const docStore = new Map<string, Map<string, FileHandle>>();

// Track the order of conversations to manage capacity and conversation eviction.
// Map iteration follows insertion order and delete+set moves a key to the end, so eviction drops
// the least recently TOUCHED conversation. register() runs every turn for files still in an
// active conversation's history, so an active conversation never becomes the eviction target.
const conversationOrder = new Map<string, true>();


// Helper function to manage conversation order and evict oldest conversations when capacity is exceeded
function touchConversation(conversationKey: string): void {
    
    // If conversation exist already, delete
    if (conversationOrder.has(conversationKey)) {
        conversationOrder.delete(conversationKey);
    
    // If conversation does not exist, but we are maxed out already
    } else if (conversationOrder.size >= FILE_REGISTRY_MAX_CONVERSATIONS) {
        
        // Get the key that is next inline to be evicted, 
        // and delete it from both registries
        const oldestKey = conversationOrder.keys().next().value;
        if (oldestKey !== undefined) {
            conversationOrder.delete(oldestKey);
            structuredDataStore.delete(oldestKey);
            docStore.delete(oldestKey);
        }
    }

    // Reinstate the conversation key to mark it as recently used
    conversationOrder.set(conversationKey, true);
}


// Creates a file registry each with a store and helper functions
function createFileRegistry(store: Map<string, Map<string, FileHandle>>): FileRegistry {
    return {
        register(conversationKey, file) {
            touchConversation(conversationKey);
            let files = store.get(conversationKey);
            if (!files) {
                files = new Map();
                store.set(conversationKey, files);
            }
            files.set(file.name, file);
        },
        lookup(conversationKey, fileName) {
            return store.get(conversationKey)?.get(fileName);
        },
        getAll(conversationKey) {
            return Array.from(store.get(conversationKey)?.values() ?? []);
        },
        getCapacity() {
            return { used: conversationOrder.size, max: FILE_REGISTRY_MAX_CONVERSATIONS };
        },
    };
}

export const structuredDataRegistry = createFileRegistry(structuredDataStore);
export const docFileRegistry = createFileRegistry(docStore);
