# To-do

## Artist submissions
- [x] **Artworks in the first profile form.** Let an artist upload their works (image, title, medium, size, year) right after the profile is saved, creating draft artworks linked to their profile for review. Upload each image in its own request, because Vercel limits request bodies to 4.5 MB.
- [ ] **Artist invites and artwork link.** Contact details stay in the restricted `Allowlist` sheet (decided: no Neon for now). A daily Apps Script sends the "add your artworks" form link with MailApp, so no Resend account is needed. Still to do: artwork file uploads through the form, and moving them into Sanity as artwork drafts. See `google-form-workflow/README.md`.
- [ ] **Google Form submission workflow.** Built in `google-form-workflow/` (press and feature items; in test). Original idea: Artists submit profile updates, press clippings, featured links and artworks through a Google Form. An Apps Script moves each response into Sanity as a draft for review, checks the sender against an allowlist, and rejects non-https links. Open questions: how to limit submitters (Google Group or allowlist check), and how to keep personal data in the sheet restricted.

## Reports
- [x] **Event report section.** Add a "Project report" group to each Event (title, intro, key figures, story sections, gallery with captions, press links) and render it on the event page. Move the Great Elephant Migration report from its Netlify page into it (content still to do: an editor fills it in the Studio).
- [ ] **"Create report" button (idea).** An Administrator-only button on the Event in the Studio. It renders the event's page in a print layout (same design as the site), adds any extra images or documents uploaded in a form on the button, makes a PDF with headless Chromium on a Vercel function, uploads it to Sanity, and attaches it to the event. Open questions: who may use it (Studio role plus a server-side check), whether drafts are included, and whether to keep earlier versions.
- [ ] **Report preview on the event page.** When a report is generated, also save an image of its first page. The event page shows that image with a "Download the report" link that opens the PDF. An inline PDF viewer is a later option; it needs the Content-Security-Policy to allow Sanity's file host in frames and doesn't display well on phones.

## Site
- [ ] Upload the real hero image in the Studio (the quilt pattern is a placeholder for the artwork photo).
- [ ] Set `INSTAGRAM_ACCESS_TOKEN` on Vercel so the Instagram section shows posts.
- [ ] Embed the Double the Donation employer-match search on Ways to Give (needs their embed snippet).
- [ ] Confirm members agree to their artwork images appearing on the site.

## Operations
- [ ] Add the Vercel domain to Sanity CORS (credentials off) so live updates work.
- [ ] Turn on two-factor authentication for the GitHub organisation.
- [ ] Delete the private `staging` dataset once it's no longer needed.
- [ ] Plan the `next-sanity` upgrade that clears the 13 (web) and 14 (studio) moderate advisories in Sanity CLI tooling.
