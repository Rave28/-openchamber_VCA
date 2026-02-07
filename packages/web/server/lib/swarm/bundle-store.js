import fs from "fs/promises";
import path from "path";
import os from "os";
import crypto from "crypto";
import { validateResultBundle } from "./types.js";

const OPENCHAMBER_USER_CONFIG_ROOT = path.join(
  os.homedir(),
  ".config",
  "openchamber",
);

const SWARM_BUNDLES_DIR = path.join(OPENCHAMBER_USER_CONFIG_ROOT, "swarm-bundles");

const resolveBundlePath = (bundleId) =>
  path.join(SWARM_BUNDLES_DIR, `${bundleId}.json`);

const safeBundleId = (value) =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : crypto.randomUUID();

export const saveResultBundle = async (bundle) => {
  const bundleId = safeBundleId(bundle?.bundleId);
  const normalized = { ...bundle, bundleId };
  const validation = validateResultBundle(normalized);
  if (!validation.ok) {
    throw new Error(`Invalid bundle: ${validation.errors.join("; ")}`);
  }

  await fs.mkdir(SWARM_BUNDLES_DIR, { recursive: true });
  await fs.writeFile(resolveBundlePath(bundleId), JSON.stringify(normalized, null, 2), "utf8");
  return normalized;
};

export const readResultBundle = async (bundleId) => {
  const id = safeBundleId(bundleId);
  try {
    const raw = await fs.readFile(resolveBundlePath(id), "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
};

export const listResultBundles = async () => {
  try {
    const entries = await fs.readdir(SWARM_BUNDLES_DIR, { withFileTypes: true });
    const ids = entries
      .filter((e) => e.isFile() && e.name.endsWith(".json"))
      .map((e) => e.name.slice(0, -".json".length));
    return ids;
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
};

