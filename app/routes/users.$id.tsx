import type { ActionFunction, LoaderFunction } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation } from "@remix-run/react";
import { validationError } from "remix-validated-form";

import { Alerts, Button, Columns, Form, Template } from "~/components";
import { formatValidator, validObjectId } from "~/helpers";
import { useTranslation, useUser } from "~/hooks";
import { db, forbidden, getStrings, getUser, redirectWith } from "~/utils";

// admins can open the users of their account, everyone else only their own profile
async function checkAccess(id: string, request: Request) {
  const { accountID, isAdmin, user } = await getUser(request);
  const allowed =
    id === user?.id ||
    (isAdmin &&
      (await db.user.count({ where: { id, accountIDs: { has: accountID } } })));
  if (!allowed) {
    throw forbidden();
  }
  return { accountID, isAdmin };
}

export const action: ActionFunction = async ({ params: { id }, request }) => {
  if (!validObjectId(id)) {
    return redirect("/users"); // todo flash invalid id message to this page
  }
  const { accountID, isAdmin } = await checkAccess(id, request);
  const validator = formatValidator("user");
  const strings = await getStrings(request);
  const { data, error } = await validator.validate(await request.formData());
  if (error) {
    return validationError(error);
  }

  const { name, email, admin } = data;

  await db.user.update({
    where: { id },
    data: {
      name,
      email,
      ...(isAdmin && {
        adminAccounts: admin
          ? { connect: { id: accountID } }
          : { disconnect: { id: accountID } },
      }),
    },
  });
  return redirectWith("/users", request, {
    success: strings.users.updated,
  });
};

export const loader: LoaderFunction = async ({ params: { id }, request }) => {
  if (!validObjectId(id)) {
    return redirect("/users"); // todo flash invalid id message to this page
  }
  await checkAccess(id, request);
  const user = await db.user.findFirst({
    select: { adminAccountIDs: true, email: true, name: true },
    where: { id },
  });
  return json(user);
};

export default function User() {
  const loaderData = useLoaderData();
  const { state } = useNavigation();
  const actionData = useActionData();
  const submitting = state !== "idle";
  const { currentAccountID, isAdmin } = useUser();
  const strings = useTranslation();
  return (
    <Template
      title={isAdmin ? strings.users.edit : strings.users.edit_profile}
      breadcrumbs={isAdmin ? [["/users", strings.users.title]] : undefined}
    >
      <Columns
        primary={
          <>
            {!submitting && actionData && <Alerts data={actionData} />}
            <Form
              form="user"
              isAdmin={isAdmin}
              values={{
                ...loaderData,
                admin: loaderData.adminAccountIDs.includes(currentAccountID),
              }}
            />
          </>
        }
      >
        <p>{strings.users.edit_description}</p>
        <p>
          <Button
            url="https://gravatar.com/"
            className="mt-3 inline-flex"
            theme="primary"
          >
            Gravatar
          </Button>
        </p>
      </Columns>
    </Template>
  );
}
