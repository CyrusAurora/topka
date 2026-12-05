// Creates a registration invite (master design D6: sign-up is by invite only) and prints the code
// and the page to register on.
//   node --env-file=.env scripts/create-invite.ts [--uses 1] [--days 7] [--code CODE] [--note TEXT] [--by NAME]
// Defaults: one use, valid for 7 days, a random code.
import { config } from "@topka/backend/config";
import { closeDb } from "@topka/backend/db";
import { createInvite } from "@topka/backend/accounts/invite";
import { InviteArgsError, parseInviteArgs } from "@topka/backend/accounts/invite-args";

const M = config.siteLocale === "en" ? {
  code: (code: string) => `Invite code: ${code}`,
  page: (url: string) => `Register at: ${url}`,
  uses: (maxUses: number, until: string) => `Uses: ${maxUses}, valid until: ${until} (UTC)`,
  note: (note: string) => `Note: ${note}`,
  exists: (code: string) => `Invite code ${code} already exists; pick another or leave out --code`,
} : {
  code: (code: string) => `邀请码：${code}`,
  page: (url: string) => `注册页：${url}`,
  uses: (maxUses: number, until: string) => `可用次数：${maxUses}，有效期至：${until}（UTC）`,
  note: (note: string) => `备注：${note}`,
  exists: (code: string) => `邀请码 ${code} 已经存在，换一个或不传 --code`,
};

let input;
try {
  input = parseInviteArgs(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof InviteArgsError)) throw error;
  console.error(error.message);
  process.exit(2);
}

try {
  const invite = await createInvite(input);
  console.log(M.code(invite.code));
  console.log(M.page(`${config.siteUrl}/register`));
  console.log(M.uses(invite.maxUses, invite.expiresAt.toISOString()));
  if (invite.note) console.log(M.note(invite.note));
} catch (error) {
  if ((error as { code?: string }).code !== "23505") throw error;
  console.error(M.exists(input.code));
  process.exitCode = 1;
} finally {
  await closeDb();
}
