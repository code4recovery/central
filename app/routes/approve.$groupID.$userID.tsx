import { json, type LoaderFunction } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";

import { Message } from "~/components";
import { formatString } from "~/helpers";
import { useTranslation } from "~/hooks";
import { db, forbidden, getStrings, getUser, sendMail } from "~/utils";

export const loader: LoaderFunction = async ({ params, request }) => {
  const { canLogIn, user: rep } = await getUser(request);
  const strings = await getStrings(request);
  const { groupID, userID } = params;

  // get the group name for the email and page
  const group = await db.group.findUniqueOrThrow({
    select: {
      accountID: true,
      name: true,
      recordID: true,
      userIDs: true,
    },
    where: {
      id: groupID,
    },
  });

  // only a rep of this group, or a user of its account, can approve
  if (
    !rep ||
    !(
      group.userIDs.includes(rep.id) ||
      (canLogIn && rep.accounts.some(({ id }) => id === group.accountID))
    )
  ) {
    throw forbidden();
  }

  // confirm requesting user exists
  const user = await db.user.findUniqueOrThrow({
    select: {
      currentAccountID: true,
      email: true,
      emailHash: true,
      id: true,
      loginToken: true,
      name: true,
    },
    where: {
      id: userID,
    },
  });

  if (!group.userIDs.includes(user.id)) {
    // approve request
    await db.group.update({
      data: {
        users: {
          connect: { id: user.id },
        },
      },
      where: { id: groupID },
    });

    // save activity
    await db.activity.create({
      data: {
        groupID,
        type: "add", // todo change this to "addGroupRep"
        userID: rep.id,
        targetID: user.id,
      },
    });

    const { buttonText, headline, instructions, subject } =
      strings.email.request_approved;

    await sendMail({
      accountID: user.currentAccountID,
      buttonLink: `/auth/${user.emailHash}/${user.loginToken}?go=/request/${group.recordID}`,
      buttonText,
      headline: formatString(headline, {
        group: group.name,
      }),
      instructions,
      request,
      subject,
      to: user.email,
    });
  }

  return json({ group: { name: group.name }, user: { name: user.name } });
};

export default function Approve() {
  const { group, user } = useLoaderData();
  const strings = useTranslation();
  return (
    <Message
      heading={strings.request.approved}
      text={formatString(strings.request.approved_description, {
        group: group.name,
        user: user.name,
      })}
    />
  );
}
