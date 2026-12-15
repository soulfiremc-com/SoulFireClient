import { createContext, use } from "react";

interface CreateInstanceContextValue {
  openCreateInstance: () => void;
}

export const CreateInstanceContext =
  createContext<CreateInstanceContextValue | null>(null);

export function useCreateInstanceContext() {
  return use(CreateInstanceContext);
}
