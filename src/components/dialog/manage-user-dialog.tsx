import { runAppPromise } from "@/lib/runtime";
import { useAtomAction } from "@/hooks/use-atom-action";
import { toFormSchema } from "@/lib/form-validation";
import { useAtomValue } from "@effect/atom-react";
import { Effect, Exit, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useForm } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { LoaderCircleIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button.tsx";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { UserRole } from "@/generated/soulfire/common_pb";
import type { UserListResponse_User } from "@/generated/soulfire/user_pb";
import { manageUserAtom } from "@/components/user-action-atoms.ts";
import { createUsernameSchema, userEmailSchema } from "@/lib/user-profile.ts";
import { getEnumEntries } from "@/lib/types.ts";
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

export function ManageUserDialog({
  open,
  setOpen,
  ...props
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
} & ({ mode: "edit"; user: UserListResponse_User } | { mode: "add" })) {
  const usersQueryOptions = useRouteContext({
    from: "/_dashboard/user/admin/users",
    select: (context) => context.usersQueryOptions,
  });
  const queryClient = useQueryClient();
  const { t } = useTranslation(["admin", "common"]);
  const formSchema = Schema.Struct({
    username: createUsernameSchema({
      min: t("users.baseUserDialog.form.username.min"),
      max: t("users.baseUserDialog.form.username.max"),
      pattern: t("users.baseUserDialog.form.username.regex"),
    }),
    email: userEmailSchema,
    role: Schema.Enum(UserRole)
      .annotate({ message: "validation:userRole" })
      .annotateKey({ messageMissingKey: "validation:userRole" }),
  });
  const submitAtom = manageUserAtom(
    props.mode === "add"
      ? { mode: "add" }
      : { mode: "edit", id: props.user.id },
  );
  const pending = AsyncResult.isWaiting(useAtomValue(submitAtom));
  const submit = useAtomAction(submitAtom);
  const form = useForm({
    defaultValues: {
      username: props.mode === "edit" ? props.user.username : "",
      email: props.mode === "edit" ? props.user.email : "",
      role: props.mode === "edit" ? props.user.role : UserRole.USER,
    },
    validators: {
      onSubmit: toFormSchema(formSchema),
    },
    onSubmit: ({ value, formApi }) => {
      // A failure keeps the form available for corrections. The atom reports it.
      const resetAdded = (exit: Exit.Exit<void, unknown>) => {
        if (Exit.isSuccess(exit) && props.mode === "add") formApi.reset();
      };
      return runAppPromise(
        submit({
          queryClient,
          usersQueryKey: usersQueryOptions.queryKey,
          values: value,
          onSaved: () => {
            setOpen(false);
          },
        }).pipe(
          Effect.flatMap((exit) =>
            Effect.sync(() => {
              resetAdded(exit);
            }),
          ),
        ),
      );
    },
  });

  return (
    <Credenza
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) form.reset();
        setOpen(nextOpen);
      }}
    >
      <CredenzaContent className="pb-4">
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <CredenzaHeader>
            <CredenzaTitle>
              {props.mode === "add"
                ? t("users.addUserDialog.title")
                : t("users.updateUserDialog.title")}
            </CredenzaTitle>
            <CredenzaDescription>
              {props.mode === "add"
                ? t("users.addUserDialog.description")
                : t("users.updateUserDialog.description")}
            </CredenzaDescription>
          </CredenzaHeader>
          <CredenzaBody className="flex flex-col gap-4">
            <form.Field name="username">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid;
                const describedBy = isInvalid
                  ? `${field.name}-description ${field.name}-error`
                  : `${field.name}-description`;
                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor={field.name}>
                      {t("users.baseUserDialog.form.username.label")}
                    </FieldLabel>
                    <Input
                      id={field.name}
                      name={field.name}
                      placeholder={t(
                        "users.baseUserDialog.form.username.placeholder",
                      )}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => {
                        field.handleChange(e.target.value);
                      }}
                      aria-invalid={isInvalid}
                      aria-describedby={describedBy}
                      disabled={pending}
                    />
                    <FieldDescription id={`${field.name}-description`}>
                      {t("users.baseUserDialog.form.username.description")}
                    </FieldDescription>
                    {isInvalid && (
                      <FieldError
                        id={`${field.name}-error`}
                        errors={field.state.meta.errors}
                      />
                    )}
                  </Field>
                );
              }}
            </form.Field>
            <form.Field name="email">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid;
                const describedBy = isInvalid
                  ? `${field.name}-description ${field.name}-error`
                  : `${field.name}-description`;
                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor={field.name}>
                      {t("users.baseUserDialog.form.email.label")}
                    </FieldLabel>
                    <Input
                      id={field.name}
                      name={field.name}
                      type="email"
                      autoComplete="off"
                      placeholder={t(
                        "users.baseUserDialog.form.email.placeholder",
                      )}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => {
                        field.handleChange(e.target.value);
                      }}
                      aria-invalid={isInvalid}
                      aria-describedby={describedBy}
                      disabled={pending}
                    />
                    <FieldDescription id={`${field.name}-description`}>
                      {t("users.baseUserDialog.form.email.description")}
                    </FieldDescription>
                    {isInvalid && (
                      <FieldError
                        id={`${field.name}-error`}
                        errors={field.state.meta.errors}
                      />
                    )}
                  </Field>
                );
              }}
            </form.Field>
            <form.Field name="role">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid;
                const describedBy = isInvalid
                  ? `${field.name}-description ${field.name}-error`
                  : `${field.name}-description`;
                const roleItems = getEnumEntries(UserRole).map((role) => ({
                  label: t(
                    `users.baseUserDialog.form.role.${role.key.toLowerCase()}`,
                  ),
                  value: String(role.value),
                }));

                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor={field.name}>
                      {t("users.baseUserDialog.form.role.label")}
                    </FieldLabel>
                    <Select
                      disabled={pending}
                      name={field.name}
                      value={String(field.state.value)}
                      onValueChange={(value) => {
                        const role = Number(value);
                        if (isUserRole(role)) field.handleChange(role);
                      }}
                      items={roleItems}
                    >
                      <SelectTrigger
                        id={field.name}
                        aria-invalid={isInvalid}
                        aria-describedby={describedBy}
                      >
                        <SelectValue
                          placeholder={t(
                            "users.baseUserDialog.form.role.placeholder",
                          )}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>
                            {t("users.baseUserDialog.form.role.label")}
                          </SelectLabel>
                          {roleItems.map((role) => (
                            <SelectItem key={role.value} value={role.value}>
                              {role.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <FieldDescription id={`${field.name}-description`}>
                      {t("users.baseUserDialog.form.role.description")}
                    </FieldDescription>
                    {isInvalid && (
                      <FieldError
                        id={`${field.name}-error`}
                        errors={field.state.meta.errors}
                      />
                    )}
                  </Field>
                );
              }}
            </form.Field>
          </CredenzaBody>
          <CredenzaFooter className="justify-between">
            <CredenzaClose
              render={<Button variant="outline" disabled={pending} />}
            >
              <XIcon />
              {props.mode === "add"
                ? t("users.addUserDialog.form.cancel")
                : t("users.updateUserDialog.form.cancel")}
            </CredenzaClose>
            <Button type="submit" disabled={pending} aria-busy={pending}>
              {pending ? (
                <LoaderCircleIcon className="animate-spin" />
              ) : props.mode === "add" ? (
                <PlusIcon />
              ) : (
                <PencilIcon />
              )}
              <span>
                {props.mode === "add"
                  ? t("users.addUserDialog.form.add")
                  : t("users.updateUserDialog.form.update")}
              </span>
            </Button>
          </CredenzaFooter>
        </form>
      </CredenzaContent>
    </Credenza>
  );
}

function isUserRole(value: number): value is UserRole {
  return value in UserRole;
}
