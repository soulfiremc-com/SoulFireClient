import { create } from "@bufbuild/protobuf";
import {
  type PovInputEvent,
  PovInputEvent_Kind as Kind,
  PovInputEventSchema,
} from "@/generated/soulfire/pov_pb";

import { Number as Num } from "effect";

function keyPress(code: number, modifiers = 0): PovInputEvent[] {
  return [1, 0].map((action) =>
    create(PovInputEventSchema, { kind: Kind.KEY, code, action, modifiers }),
  );
}

// The hidden textarea contains committed input, not the native field's contents.
export function textInputEvents(value: string): PovInputEvent[] {
  const events: PovInputEvent[] = [];
  for (const character of value.replaceAll(/\r\n?/gu, "\n")) {
    const code = character.codePointAt(0) ?? 0;
    if (character === "\n") events.push(...keyPress(257));
    else if (character === "\t") events.push(...keyPress(258));
    else if (
      code >= 32 &&
      !Num.between(code, { minimum: 0xd8_00, maximum: 0xdf_ff })
    )
      events.push(create(PovInputEventSchema, { kind: Kind.CHARACTER, code }));
  }
  return events;
}

// Soft keyboards can request deletion without providing a physical key code.
export function textEditEvents(
  event: Pick<InputEvent, "inputType" | "isComposing">,
): PovInputEvent[] {
  if (event.isComposing) return [];
  switch (event.inputType) {
    case "deleteContentBackward": {
      return keyPress(259);
    }
    case "deleteContentForward": {
      return keyPress(261);
    }
    case "deleteWordBackward": {
      return keyPress(259, 2);
    }
    case "deleteWordForward": {
      return keyPress(261, 2);
    }
    default: {
      return [];
    }
  }
}
