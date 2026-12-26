import type { LoaderFunction } from "@remix-run/node";
import { changeAccount, db, getStrings, getUser, redirectWith } from "~/utils";

export const loader: LoaderFunction = async ({ request, params }) => {
  const { user } = await getUser(request);
  const { id: currentAccountID } = params;
  const strings = await getStrings(request);

  if (!user?.accounts.some(({ id }) => id === currentAccountID)) {
    return redirectWith("/", request, { error: strings.account.notFound });
  }

  await db.user.update({
    where: { id: user.id },
    data: { currentAccountID },
  });

  const account = await db.account.findUnique({
    where: { id: currentAccountID },
  });

  return account
    ? changeAccount(request, account)
    : redirectWith("/", request, { error: strings.account.notFound });
};
