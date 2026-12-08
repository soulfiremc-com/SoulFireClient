import { createRpcClient } from "@/lib/rpc";
import { toFormSchema } from "@/lib/form-validation";
import { Effect, Schema } from "effect";
import { ConnectError } from "@connectrpc/connect";

import { useForm } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { LoaderCircleIcon, PlusIcon, XIcon } from "lucide-react";
import { usePostHog } from "posthog-js/react";
import { type ReactNode, use, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button.tsx";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field.tsx";
import { Input } from "@/components/ui/input.tsx";
import { createInstanceNameSchema } from "@/lib/instance-name.ts";
import { InstanceService } from "@/generated/soulfire/instance_pb";
import { isPostHogConfigured } from "@/lib/posthog.ts";
import { TransportContext } from "../providers/transport-context.tsx";
import {
  Credenza,
  CredenzaBody,
  CredenzaClose,
  CredenzaContent,
  CredenzaDescription,
  CredenzaFooter,
  CredenzaHeader,
  CredenzaTitle,
} from "../ui/credenza.tsx";
import { CreateInstanceContext } from "./create-instance-context.ts";

export function CreateInstanceProvider(props: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useMemo(
    () => ({
      openCreateInstance: () => {
        setOpen(true);
      },
    }),
    [],
  );

  return (
    <>
      <CreateInstanceContext value={value}>
        {props.children}
      </CreateInstanceContext>
      <CreateInstanceDialog open={open} setOpen={setOpen} />
    </>
  );
}

interface FormType {
  friendlyName: string;
}

function CreateInstanceDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const instanceListQueryOptions = useRouteContext({
    from: "/_dashboard",
    select: (context) => context.instanceListQueryOptions,
  });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const transport = use(TransportContext);
  const posthog = usePostHog();
  const { t } = useTranslation("common");
  const formSchema = Schema.Struct({
    friendlyName: createInstanceNameSchema({
      required: t("instanceName.required"),
      max: t("instanceName.max"),
      singleLine: t("instanceName.singleLine"),
    }),
  });
  const addMutation = useMutation({
    mutationKey: ["instance", "create"],
    mutationFn: async (values: FormType) => {
      if (transport === null) {
        toast.info(t("demoReadOnly"));
        setOpen(false);
        return undefined;
      }

      const instanceService = createRpcClient(InstanceService, transport);
      const promise = Effect.runPromise(
        Schema.decodeEffect(formSchema)(values).pipe(
          Effect.flatMap(({ friendlyName }) =>
            instanceService.createInstance({ friendlyName }),
          ),
        ),
      );
      toast.promise(promise, {
        loading: t("dialog.createInstance.createToast.loading"),
        success: (r) => {
          if (isPostHogConfigured) {
            posthog.capture("instance_created");
          }
          setOpen(false);
          void navigate({
            to: "/instance/$instance",
            params: { instance: r.id },
          });
          return t("dialog.createInstance.createToast.success");
        },
        error: (e) => {
          console.error(e);
          return {
            message: t("dialog.createInstance.createToast.error"),
            description: ConnectError.from(e).rawMessage,
          };
        },
      });

      return promise;
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: instanceListQueryOptions.queryKey,
      });
    },
  });
  const form = useForm({
    defaultValues: {
      friendlyName: "",
    },
    validators: {
      onSubmit: toFormSchema(formSchema),
    },
    onSubmit: async ({ value, formApi }) => {
      try {
        await addMutation.mutateAsync(value);
        formApi.reset();
      } catch {
        // The mutation reports errors and keeps the draft available for corrections.
      }
    },
  });

  return (
    <Credenza open={open} onOpenChange={setOpen}>
      <CredenzaContent className="pb-4">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <CredenzaHeader>
            <CredenzaTitle>{t("dialog.createInstance.title")}</CredenzaTitle>
            <CredenzaDescription>
              {t("dialog.createInstance.description")}
            </CredenzaDescription>
          </CredenzaHeader>
          <form.Subscribe selector={(state) => state.isSubmitting}>
            {(isSubmitting) => (
              <>
                <CredenzaBody>
                  <form.Field name="friendlyName">
                    {(field) => {
                      const isInvalid =
                        field.state.meta.isTouched && !field.state.meta.isValid;
                      return (
                        <Field data-invalid={isInvalid}>
                          <FieldLabel htmlFor={field.name}>
                            {t("dialog.createInstance.form.friendlyName.label")}
                          </FieldLabel>
                          <Input
                            id={field.name}
                            name={field.name}
                            autoFocus
                            // Read-only keeps focus in the field while it saves.
                            readOnly={isSubmitting}
                            aria-busy={isSubmitting}
                            placeholder={t(
                              "dialog.createInstance.form.friendlyName.placeholder",
                            )}
                            value={field.state.value}
                            onBlur={field.handleBlur}
                            onChange={(e) => {
                              field.handleChange(e.target.value);
                            }}
                            aria-invalid={isInvalid}
                          />
                          <FieldDescription>
                            {t(
                              "dialog.createInstance.form.friendlyName.description",
                            )}
                          </FieldDescription>
                          {isInvalid && (
                            <FieldError errors={field.state.meta.errors} />
                          )}
                        </Field>
                      );
                    }}
                  </form.Field>
                </CredenzaBody>
                <CredenzaFooter className="justify-between">
                  <CredenzaClose
                    render={
                      <Button variant="outline" disabled={isSubmitting} />
                    }
                  >
                    <XIcon />
                    {t("dialog.createInstance.form.cancel")}
                  </CredenzaClose>
                  <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? (
                      <LoaderCircleIcon
                        className="animate-spin"
                        data-icon="inline-start"
                      />
                    ) : (
                      <PlusIcon data-icon="inline-start" />
                    )}
                    {t("dialog.createInstance.form.create")}
                  </Button>
                </CredenzaFooter>
              </>
            )}
          </form.Subscribe>
        </form>
      </CredenzaContent>
    </Credenza>
  );
}
