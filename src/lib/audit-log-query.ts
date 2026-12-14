import { Clock, Effect } from "effect";
import { queryOptions } from "@tanstack/react-query";
import { demoAuditLog } from "@/demo-data.ts";
import {
  type InstanceAuditLogResponse,
  InstanceService,
} from "@/generated/soulfire/instance_pb";
import { queryKeys } from "@/lib/query-keys.ts";
import { createRpcClient } from "@/lib/rpc";
import { appManagedRuntime } from "@/lib/runtime.ts";
import { createTransport } from "@/lib/web-rpc.ts";

/// Shared query options for the audit log of an instance. The audit log page
/// and the overview read the same cache entry. Demo mode returns demo entries.
export function instanceAuditLogQueryOptions(instanceId: string) {
  return queryOptions({
    queryKey: queryKeys.instanceAuditLog(instanceId),
    queryFn: ({ signal }): Promise<InstanceAuditLogResponse> =>
      // oxlint-disable-next-line eslint/no-restricted-properties -- TanStack Query's queryFn must return a Promise, so the query runs its Effect here.
      appManagedRuntime.runPromise(
        Effect.suspend(() => {
          const transport = createTransport();
          return transport === null
            ? Clock.currentTimeMillis.pipe(Effect.map(demoAuditLog))
            : createRpcClient(InstanceService, transport).getAuditLog(
                { id: instanceId },
                { signal },
              );
        }),
      ),
  });
}
