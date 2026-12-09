# Canvas Attendance With Tags

A Chrome extension that takes attendance in Canvas Roll Call from a CSV file and can add a badge (tag) to every student marked present.

- Marks students **present**, **absent** or **late** from a Zoom meeting report or a simple CSV.
- Can mark every student who isn't in the CSV as **absent**.
- Can add a badge such as **Office Hours** or **Study Hall** to every present student.
- Shows totals when it finishes.

## Install

1. Download this repository: **Code → Download ZIP**, then unzip it. Or clone it with git.
2. In Chrome, go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped folder (the one containing `manifest.json`).
5. Click **Details** on the extension and check that **Site access** is **On all sites**. Roll Call runs in a frame on a different site from Canvas, so the extension needs access to both.
6. Pin the extension to the toolbar using the puzzle-piece icon.

## Use

1. Open the Roll Call attendance page for your course in Canvas.
2. Click the extension icon.
3. Choose your CSV file. The popup shows how many students it read.
4. Set the options:
   - **Mark unlisted students absent:** marks anyone still unmarked as absent after the CSV students are done.
   - **Badge:** adds the chosen badge to every student who ends up present. Choose **No badge** to skip this.
5. Click **Take Attendance** and keep the popup open until the totals appear. With a badge selected, this takes about 1 second per student.

The popup remembers the checkbox and badge choices between uses.

## CSV formats

**Zoom meeting report.** Recognized by its `User Name` and `User Email` header columns. Everyone listed is marked present. Name suffixes ` - EVA` and ` - Student` are removed.

**Simple CSV.** Two columns, name then status, and no header row:

```csv
Jane Doe,present
"Smith, John",absent
Alex Lee,late
```

The status must be `present`, `absent` or `late`. Names are matched loosely, so "Smith, John" matches "John Smith", and partial names also match.

## Troubleshooting

| Problem | Fix |
|---|---|
| "No student list found" | Refresh the Canvas tab and try again. You need to do this after the extension is installed, reloaded or updated. If it still fails, check that **Site access** is **On all sites**. |
| Badges stop partway through | Someone probably added, removed or reordered badges in Roll Call's **Manage badges**. See [Badges](#badges) below. |
| "A previous run is still in progress" | A run started earlier is still working on the page. Wait for it to finish. |
| Need more detail | Right-click the Roll Call page → **Inspect** → **Console**. Every action the extension takes is logged there, starting with `Canvas Attendance:`. |

## Updating

1. Replace the files in your extension folder with the new versions.
2. Go to `chrome://extensions` and click the reload icon on the extension.
3. Refresh any open Canvas tabs.

## Badges

Chrome won't let an extension press keys on a page, so the extension copies what you would do with the keyboard. For each present student it:

1. Focuses the student's name.
2. Moves 1 Tab stop forward and opens **more**.
3. Moves a set number of Tab stops forward and clicks the badge.

Before clicking, it checks that the element's label matches the badge name. If the label doesn't match, it looks for the badge by name instead. If it can't find the badge, it stops rather than clicking something else.

The Tab count for each badge is its position in Roll Call's badge list plus 3:

| Badge | Tabs |
|---|---|
| Email / EE | 4 |
| Excused Absence | 5 |
| In-Person | 6 |
| Office Hours | 7 |
| Parent Square | 8 |
| Study Hall | 9 |
| Submission | 10 |
| Text | 11 |
| V2V | 12 |
| Zoom 1:1 | 13 |

**To add, remove or reorder badges**, change both of these, using exactly the same names:

- `BADGE_TAB_COUNTS` near the top of `content.js`
- the `<option>` list in `popup.html`

The extension assumes the badge form starts blank for each student, with no badges already applied.

## Files

| File | Purpose |
|---|---|
| `manifest.json` | Extension name, version and permissions |
| `popup.html`, `popup.js`, `style.css` | The popup: file picker, options and totals |
| `content.js` | Runs in the Roll Call page: matches names, clicks attendance toggles and applies badges |
| `icons/` | Toolbar icons |
