import { assertDefined } from "@/lib/assert-defined";
import { createContext, use } from "react";

interface CreateInstanceContextValue {
  openCreateInstance: () => void;
}

export const CreateInstanceContext =
  createContext<CreateInstanceContextValue | null>(null);

export function useCreateInstanceContext(): CreateInstanceContextValue {
  return assertDefined(
    use(CreateInstanceContext),
    "CreateInstanceContext is used outside its provider",
  );
}
