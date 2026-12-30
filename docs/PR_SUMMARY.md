# Interactive troubleshooting for support staff

The guide library owns the release. One guide can include a branching procedure. Four network procedures each rely on seven additional stage-specific guides. The initial mapping covers 225 procedures across 253 of 767 released guides. Twelve procedures are shared subflows. Procedures do not increase the guide count.

## Managing a procedure

1. Open **Admin → Guides → Source checks → Interactive procedures**. Select a model or search by symptom.
2. Open a guide and scroll to **Interactive troubleshooting**. Select a step to inspect its source and choices. Edit the title, wording or destinations. **Follow choice** moves through the editor. **Restore original step** resets only that step.
3. To keep the current written guide without offering the procedure, clear **Offer the interactive procedure with this guide**. Save the draft. Use **Preview → Interactive procedure** to inspect the saved customer wording. Technical steps can be limited to existing observations or a technician handoff. A source edit never disables the safety filter.
4. Use **Mark reviewed** and **Publish** after verifying both formats. Until publication, the previous public revision stays active. Switching to **Internal only** takes effect when saved. **Unpublish** revokes the guide and its procedure, including linked media. Restoring a historical revision creates a draft.
5. When an associated network guide changes, its dependent procedure pauses. Recheck the related guides in the editor, enable the procedure and publish a reviewed revision. If a referenced subflow is unavailable, the affected step offers a handoff. The other guides remain available.

## Customer behavior

- The assistant uses the current product and the released library. A model can prioritize comparable candidates. Instructions, figures, measurement rules and handoffs come from the authorized procedure. The model cannot supply new repair steps.
- The original text and image support path remains available for unmatched questions and for other products. Within an interactive card, step questions retain progress. A change of product or an emergency interrupts the active procedure.
- The browser verifies the release tag before continuing. Readings are never clearance for hardware work. Only explicit confirmation counts as solved. A handoff records the chosen channel, and a customer can review, redact and download the report before sharing.
- During a verified Neon quota suspension a temporary pinned release allows read-only access. Database writes, administrator access, analytics, online models and retained reports pause. Local PDF export and approved contacts remain available. Reconnect to the primary on the next successful request. A retained snapshot expires automatically and cannot be refreshed by changing the date.

## Release engineering

The public repository contains sanitized procedure templates, approved compressed images, the guide binding index and software. It must not contain the SQL workspace, private procedures, raw exports, customer records, shared credentials or recovery bundle. Original image or template changes require a new review. The optional intake script stages source material only in ignored private-data. Generated intake data does not publish itself. The image verification step checks each approved derivative before building.

A deployment built from an approved temporary release may be tagged with the literal marker `[pinned-recovery]` in its commit subject. In that case a Git build **without** the pinned release is ignored to prevent it from replacing the prepared deployment. Promote the independently built production artifact with its verified bundle. Normal commits continue through Vercel Git integration.

Run `npm run typecheck`, `npm test`, and `npm run build`. The optional PostgreSQL test uses a temporary database on loopback only. Verify the four model packs, the illustrated G1 temperature card, voltage clarification, a withdrawn flow and a redacted email attachment. Never run bulk regression against a production database.
