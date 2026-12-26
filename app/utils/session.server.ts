import type { Account } from "@prisma/client";
import { createCookieSessionStorage, json, redirect } from "@remix-run/node";

import parser from "accept-language-parser";

import { config, formatString } from "~/helpers";
import { type Alert as AlertType, isLanguage } from "~/types";
import { db } from "./db.server";

import * as translations from "../i18n";

if (!process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET must be set");
}

// Routes that work without an account. Any other route needs a user who can log in,
// also one that is added later.
const publicRoutes = [
  "root", // only the visitor's own details, see getUserOrRedirect
  "routes/_index",
  "routes/auth.$emailHash.$loginToken",
  "routes/auth.out",
  "routes/feeds.$accountID",
  "routes/logo[.]svg",
  "routes/request.($recordID).($slug)",
];

// Group reps open this from an email. It needs a session, and checks the rest itself.
const approveRoute = "routes/approve.$groupID.$userID";

const storage = createCookieSessionStorage({
  cookie: {
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 30,
    name: "session",
    path: "/",
    sameSite: "lax",
    secrets: [process.env.SESSION_SECRET],
    secure: process.env.NODE_ENV === "production",
  },
});

export async function authorize(routeID: string, request: Request) {
  if (publicRoutes.includes(routeID)) return;
  const { canLogIn, user } = await getUser(request);
  if (!canLogIn && !(user && routeID === approveRoute)) {
    throw unauthorized(request);
  }
}

export async function changeAccount(request: Request, account: Account) {
  const session = await getSession(request);
  const strings = await getStrings(request);
  session.set("currentAccountID", account.id);
  session.flash(
    "success",
    formatString(strings.account.switched, { name: account.name }),
  );
  return redirect("/", {
    headers: {
      "Set-Cookie": await storage.commitSession(session),
    },
  });
}

export async function createUserSession({
  id,
  currentAccountID,
  go,
}: {
  id: string;
  currentAccountID: string;
  go?: string;
}) {
  const session = await storage.getSession();
  session.set("id", id);
  session.set("currentAccountID", currentAccountID);
  return redirect(go ?? config.home, {
    headers: {
      "Set-Cookie": await storage.commitSession(session),
    },
  });
}

export function forbidden() {
  return new Response(null, { status: 403, statusText: "Forbidden" });
}

export async function getIDs(request: Request) {
  const session = await getSession(request);
  return {
    accountID: session.get("currentAccountID") as string,
    userID: session.get("id") as string,
  };
}

export async function getSession(request: Request) {
  return await storage.getSession(request.headers.get("Cookie"));
}

export async function getStrings(request: Request) {
  const language =
    parser.pick(["en", "es"], request.headers.get("accept-language") ?? "") ??
    "";
  return isLanguage(language) ? translations[language] : translations.en;
}

export async function getUser(request: Request) {
  const { accountID, userID } = await getIDs(request);
  const user = userID
    ? await db.user.findFirst({
        select: {
          id: true,
          currentAccountID: true,
          adminAccountIDs: true,
          name: true,
          emailHash: true,
          accounts: {
            select: {
              id: true,
              name: true,
              theme: true,
              url: true,
            },
          },
        },
        where: { id: userID },
      })
    : undefined;

  // loaders and actions use the account in the session, so it has to be theirs too
  const canLogIn =
    !!user &&
    [accountID, user.currentAccountID].every((accountID) =>
      user.accounts.some(({ id }) => id === accountID),
    );

  const isAdmin = canLogIn && user.adminAccountIDs.includes(accountID);

  return { accountID, canLogIn, isAdmin, user };
}

export async function getUserOrRedirect(request: Request) {
  const { pathname } = new URL(request.url);

  // limited number of public routes on the site
  const routeIsLoggedOut = pathname === "/" || pathname.startsWith("/auth/");

  // request form and approve link also work without an account
  const routeIsPublic =
    pathname === "/request" ||
    pathname.startsWith("/request/") ||
    pathname.startsWith("/approve/") ||
    routeIsLoggedOut;

  const { accountID, canLogIn, isAdmin, user } = await getUser(request);

  if (user) {
    if (routeIsLoggedOut) {
      throw redirect(canLogIn ? config.home : "/request");
    } else if (!routeIsPublic && !canLogIn) {
      throw unauthorized(request);
    }

    await db.user.update({
      data: { lastSeen: new Date() },
      where: { id: user.id },
    });
  } else if (!routeIsPublic) {
    throw unauthorized(request);
  }

  const account = user?.accounts.find(({ id }) => id === accountID);

  const theme = account?.theme ?? config.defaultTheme;

  return {
    ...user,
    currentAccountID: accountID,
    isAdmin,
    accountUrl: account?.url,
    theme: config.themes[theme as keyof typeof config.themes],
  };
}

export async function jsonWith(request: Request, payload: object) {
  const session = await getSession(request);

  const info = session.get("info") as string;
  const error = session.get("error") as string;
  const warning = session.get("warning") as string;
  const success = session.get("success") as string;
  const alert =
    info || error || warning || success
      ? {
          info,
          error,
          warning,
          success,
        }
      : undefined;

  return json(
    { ...payload, alert },
    {
      headers: {
        "Set-Cookie": await storage.commitSession(session),
      },
    },
  );
}

export async function logout(request: Request, go = "/") {
  const session = await getSession(request);
  return redirect(go, {
    headers: {
      "Set-Cookie": await storage.destroySession(session),
    },
  });
}

export async function redirectWith(
  route: string,
  request: Request,
  payload: {
    [Property in keyof AlertType]: string;
  },
) {
  const session = await getSession(request);
  session.flash(Object.keys(payload)[0], Object.values(payload)[0]);
  return redirect(route, {
    headers: {
      "Set-Cookie": await storage.commitSession(session),
    },
  });
}

export async function requireAdmin(request: Request) {
  const { isAdmin } = await getUser(request);
  if (!isAdmin) {
    throw forbidden();
  }
}

function unauthorized(request: Request) {
  const { pathname } = new URL(request.url);
  const searchParams = new URLSearchParams({ go: pathname });
  return redirect(`/?${searchParams}`);
}
