---
title: Give my agent some of my Drive folders
status: proposed
actors: [developer, consultant, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-04
---

# Give my agent some of my Drive folders

As a person who connected Google Drive or OneDrive, I want to name the folders the account
reaches and give a mission some of them, so that my agent works in a client's or a project's tree
without reaching everything my account can open. Connecting the drive itself: "Reach my Google
Drive" and "Reach my OneDrive" in [Run Vaubaan on my computer](run-vaubaan-on-my-computer.md); the model, in ADR
[drive-folder-is-a-resource-proven-by-its-parents](../decisions/drive-folder-is-a-resource-proven-by-its-parents.md).

## Name the folders a Drive account reaches

status: proposed
requires: account
creates: resource
delivers: each-hand-gives-less
spec: ../spec/vaubaan-gateway-02-domain.md#22-definitions
acceptance:

- On a Google Drive or OneDrive account page, the owner pastes folder links or ids in the "Folders" setting; saving refreshes the account at once.
- Each folder becomes a resource of the account, named by its path ("My Drive / Clients / Acme"); a link that names no folder the account can open fails the refresh with that link named.
- While the setting names at least one folder, the whole drive is no longer a resource of the account, and a mission that held it is refused on its next call.
- With the setting empty, the account's one resource is its whole drive, as before.

## Choose a mission's Drive folders

status: proposed
requires: mission, account, resource
delivers: each-hand-gives-less
spec: ../spec/vaubaan-gateway-02-domain.md#22-definitions
acceptance:

- The mission's account picker lists the account's folders, each ticked as a whole, like any other resource.
- A file created or moved into a chosen folder, at any depth, is reached without editing the mission.

## Let my agent work only under the mission's folders

status: proposed
requires: mission, resource
creates: event
spec: ../spec/gateway-risk-model.md#73-a-resource-placed-by-a-filter
acceptance:

- Listing, reading, uploading or creating a folder with the id of an item outside the mission's folders is refused and changes nothing in the drive, whatever the id was learned from.
- A search answers only the items under the mission's folders; the others are dropped without being counted.
- A shortcut is never followed: its target is reached only when it is itself under a mission's folder.
- An item whose chain of parents does not reach the folder (an item shared with the person, an item with several parents, the drive's top) is refused.
- A folder removed from the account's setting is refused from the next call, even before the refresh.
