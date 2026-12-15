import { createContext } from "react";
import type {
  SettingsDefinition,
  SettingsEntryIdentifier,
} from "@/generated/soulfire/common_pb";

export interface SettingsRegistry {
  definitions: SettingsDefinition[];
  getDefinition: (
    id: SettingsEntryIdentifier | undefined,
  ) => SettingsDefinition | undefined;
  getDefinitionByKey: (
    namespace: string,
    key: string,
  ) => SettingsDefinition | undefined;
}

export const SettingsRegistryContext = createContext<SettingsRegistry | null>(
  null,
);

export function createSettingsRegistry(
  definitions: SettingsDefinition[],
): SettingsRegistry {
  // Create a map for O(1) lookup
  const definitionMap = new Map<string, SettingsDefinition>();
  for (const def of definitions) {
    if (def.id) {
      const key = `${def.id.namespace}:${def.id.key}`;
      definitionMap.set(key, def);
    }
  }

  return {
    definitions,
    getDefinition: (id) => {
      if (!id) return undefined;
      return definitionMap.get(`${id.namespace}:${id.key}`);
    },
    getDefinitionByKey: (namespace, key) =>
      definitionMap.get(`${namespace}:${key}`),
  };
}
