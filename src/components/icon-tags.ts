import { Record as Rec } from "effect";
import tags from "lucide-static/tags.json" with { type: "json" };

export function getAllIconTags() {
  return Rec.toEntries(tags);
}
