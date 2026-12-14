# Google Form submissions → Sanity drafts

Artists send press clippings and featured links through a Google Form. An Apps Script checks each sender against an allowlist and creates a **draft** `newsItem` in Sanity for review. Nothing is published automatically, and email addresses are never written to Sanity.

**Version 1 scope:** press and feature items only. Profile updates and artworks are marked *Needs review* and the admin is emailed. They join the workflow in a later version.

## Files
- `Code.gs`: the Apps Script (paste into the sheet's script editor).

## 1. The sheet
Create a Google Sheet, then **Insert → Form** is not needed; instead create the form from the sheet's *Form* menu so responses land in it. Name the sheet tabs exactly:

| Tab | Purpose | Columns (row 1) |
|---|---|---|
| `Form responses 1` | Created by the form. Add a `Status` column at the end. | Timestamp, Email address, Type, Title, Source, Date, Link, Details, Status |
| `Allowlist` | Approved artists. Private. | `email`, `memberId`, `active` (TRUE/FALSE) |
| `Log` | Written by the script. | Timestamp, Email, Action, Detail |

`memberId` is the artist's Sanity id, e.g. `member-abhishek-nigam`. Add a row here when you send an invite.

## 2. The form
Questions, in any order (columns are found by name):
- **Type** (multiple choice): `Press or feature` (the only type handled in v1), `Profile update`, `Artwork`.
- **Title** (short answer, required).
- **Source** (short answer): the outlet, e.g. "Danville San Ramon".
- **Date** (date).
- **Link** (short answer, required): a full https address.
- **Details** (paragraph): anything else for the admin.

Settings:
- **Responses → Require sign-in** on. This gives the script the sender's verified Google email.
- **Responses → Limit to 1 response** off; **Allow response editing** off.
- Turn off *Collect email addresses* if the sign-in setting is on (it is not needed twice).

## 3. Privacy and sharing
- Share the sheet with **specific people only**, never "anyone with the link". Give editor access to one or two admins.
- Turn on two-factor authentication for those Google accounts.
- Archive processed rows (move them to another tab) and delete archives after 90 days.

## 4. Script properties (Apps Script → Project Settings → Script properties)
| Key | Value |
|---|---|
| `SANITY_PROJECT_ID` | `jh3pdn6m` |
| `SANITY_DATASET` | `staging` while testing, then `production` |
| `SANITY_API_WRITE_TOKEN` | A **separate** Editor token for this script (create it in sanity.io/manage → API → Tokens). Do not reuse the Vercel token. |
| `ADMIN_EMAIL` | Where review and error emails go |
| `DRY_RUN` | `true` for testing. The script does nothing to Sanity while this is anything other than `false`. |

## 5. Install
1. Paste `Code.gs` into the sheet's script editor and save.
2. Run `setupTriggers` once and approve the permissions.
3. Submit a test response from an allowlisted account.

## 6. Test checklist
- [ ] With `DRY_RUN=true`, a test response is logged as `dry run` and its row shows `Done (dry run)`.
- [ ] An address not on the Allowlist is rejected and the admin is emailed.
- [ ] A link that is not https is rejected with `Error: link must be a full https address`.
- [ ] With `SANITY_DATASET=staging` and `DRY_RUN=false`, a draft `newsItem` appears in the staging Studio, unpublished.
- [ ] The artist gets the confirmation email.
- [ ] Only then switch `SANITY_DATASET` to `production`.

## Known limits (v1)
- `newsItem` has no link to a member, so press items are not yet tied to an artist. Adding a `submittedBy` reference is a small schema change for a later version.
- Failed rows retry every 15 minutes until they succeed; a row with a bad link stays in `Error` and needs fixing in the sheet.
- Apps Script and MailApp have daily quotas (MailApp: about 100 emails a day on a free Google account). Fine for this volume.
- Not yet run against a live Google account or Sanity. Test on staging first.
