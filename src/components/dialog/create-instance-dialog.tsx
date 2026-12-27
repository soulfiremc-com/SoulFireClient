import { runAppPromise } from "@/lib/runtime";
import { useAtomAction } from "@/hooks/use-atom-action";
import { toFormSchema } from "@/lib/form-validation";
import { Effect, Exit, Schema } from "effect";

import { useForm } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { LoaderCircleIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button.tsx";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field.tsx";
import { Input } from "@/components/ui/input.tsx";
import { createInstanceNameSchema } from "@/lib/instance-name.ts";
import type { InstanceCreateResponse } from "@/generated/soulfire/instance_pb";
import { createInstanceAtom } from "@/components/instance-action-atoms.ts";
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
  const { t } = useTranslation("common");
  const formSchema = Schema.Struct({
    friendlyName: createInstanceNameSchema({
      required: t("instanceName.required"),
      max: t("instanceName.max"),
      singleLine: t("instanceName.singleLine"),
    }),
  });
  const createInstance = useAtomAction(createInstanceAtom);
  const form = useForm({
    defaultValues: {
      friendlyName: "",
    },
    validators: {
      onSubmit: toFormSchema(formSchema),
    },
    onSubmit: ({ value, formApi }) => {
      // The atom reports errors, and the draft stays available for corrections.
      const openCreated = (
        exit: Exit.Exit<InstanceCreateResponse | undefined, unknown>,
      ) => {
        if (Exit.isFailure(exit)) return;
        setOpen(false);
        if (exit.value !== undefined)
          void navigate({
            to: "/instance/$instance",
            params: { instance: exit.value.id },
          });
        formApi.reset();
      };
      return runAppPromise(
        createInstance({
          queryClient,
          instanceListQueryKey: instanceListQueryOptions.queryKey,
          friendlyName: value.friendlyName,
        }).pipe(
          Effect.flatMap((exit) =>
            Effect.sync(() => {
              openCreated(exit);
            }),
          ),
        ),
      );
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
                    <span>{t("dialog.createInstance.form.create")}</span>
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
