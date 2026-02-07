import { createSwarmEventStore } from "./event-store.js";
import { readSwarmSettings } from "./settings.js";

let defaultStore = null;
let defaultStoreMaxEvents = null;

const getDefaultStore = () => {
  if (defaultStore) return defaultStore;
  defaultStore = createSwarmEventStore({ namespace: "default" });
  return defaultStore;
};

const getConfiguredStore = async () => {
  const settings = await readSwarmSettings();
  const maxEvents = settings.eventMaxEvents;
  if (!defaultStore || defaultStoreMaxEvents !== maxEvents) {
    defaultStore = createSwarmEventStore({ namespace: "default", maxEvents });
    defaultStoreMaxEvents = maxEvents;
  }
  return defaultStore;
};

export const emitSwarmEvent = async (event) => {
  const store = await getConfiguredStore();
  return store.append(event);
};

export const listSwarmEventsSince = async (cursor) => {
  const store = await getConfiguredStore();
  return store.listSince(cursor);
};

export const getSwarmEventsFilePath = () => {
  const store = defaultStore ?? getDefaultStore();
  return store.filePath;
};
