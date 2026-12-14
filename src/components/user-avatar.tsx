import * as React from "react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar.tsx";
import { nowMillis } from "@/lib/clock.ts";
import { getGravatarUrl } from "@/lib/utils.tsx";

// Emails without a Gravatar, with the time the request failed. Other avatars
// skip the request for 15 minutes, so a user who adds a Gravatar sees it
// within that time.
const missingGravatars = new Map<string, number>();
const MISSING_GRAVATAR_TTL_MS = 15 * 60 * 1000;

function isMissingGravatar(email: string) {
  const failedAt = missingGravatars.get(email);
  return (
    failedAt !== undefined && nowMillis() - failedAt < MISSING_GRAVATAR_TTL_MS
  );
}

export const UserAvatar = React.memo(function UserAvatar(props: {
  username: string;
  email: string;
  className?: string;
}) {
  // Keyed by email, so a changed email loads its own avatar.
  const [failedEmail, setFailedEmail] = React.useState<string>();
  const failed = failedEmail === props.email || isMissingGravatar(props.email);

  return (
    <Avatar className={props.className}>
      {!failed && (
        <AvatarImage
          onLoadingStatusChange={(status) => {
            if (status === "error") {
              missingGravatars.set(props.email, nowMillis());
              setFailedEmail(props.email);
            }
          }}
          src={getGravatarUrl(props.email)}
          alt={props.username}
        />
      )}
      <AvatarFallback>
        {props.username.slice(0, 2).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
});
