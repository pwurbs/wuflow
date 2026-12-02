# wuFlow Usage Guide

wuFlow runs in current versions of common modern browsers, but it is tested only in Chrome.

## First Login & Initial Setup

When you start the application for the very first time, the system automatically creates an initial sysadmin account.
- **Email**: `admin@local` as default or use the one you defined in the `WF_INITIAL_ADMIN_EMAIL` (if using Docker) or `-initial-admin-email` argument when starting the app.
- **Password**: The password you defined in the `WF_INITIAL_ADMIN_PASSWORD` (if using Docker) or `-initial-admin-password` argument when starting the app.

Once you are logged in, it's recommended to navigate to the **System Settings View** to adapt the initial user, e.g. setting a new password or to create additional users.
Only users having the sysadmin role are allowed to access the system settings view.

## The Interface

wuFlow is built with a clearly arranged layout that combines all relevant information in one view:
- **Main Menu**: In the left sidebar, you can switch between the different views of the application, in three sections: your personal view (My Work), the selected project (New issue, Backlog, Board, Archive, Releases, Project Settings) and the system (System Settings)
- **Links**: Every view and every opened issue has its own address in the browser. Bookmark it, reload it or send it to a colleague, and the browser's Back and Forward buttons move between the views. Ctrl/Cmd-click on a menu entry opens the view in a new tab. If you are not logged in, wuFlow opens the page after the login.
- **My Work**: Your active issues across all projects in one view, with your personal planning (see [The My Work View](#the-my-work-view))
- **Board** (Main view): Displays issues in the usual Kanban style with configurable columns. You can freely drag and drop issues between columns and change the order within one column. Click on an issue card to view and adapt details. Right-click a card on the Board or in the Backlog for its context menu: move it to the top or bottom, set or remove high priority, assign it to yourself or unassign it, copy the issue ID or a link to it.
- **Planning Sidebar**: Placed on the right, this simple calendar view allows you to plan issues by dragging them to a specific date. This allows you additionally to plan issues and tasks over the next 10 days, keeping an eye on upcoming deadlines.
- **User Menu**: In the top right corner, there is the menu of the currently logged in user, shown with its name. Opened, it shows the email and role, password management and log out.
- **Project Selection**: Select the project for which you want to see issues on the boards and in the planning sidebar.
- **Filter Bar**: Placed above the board, this bar allows you to filter by label, priority, assignee, release, and text. The text filter matches the issue number, title and description; `#12` matches exactly issue 12, `12` every number containing 12. The filter influences the shown issue cards and planning entries.
- **Backlog / Archive View**: Switches the main area to a list-based layout for managing open issues (Backlog) or completed and archived issues (Archive).
- **Releases View**: Shows all releases for the selected project, grouped into open and closed sections. Accessible to all users for team-wide visibility; creating and managing releases requires Admin or Sysadmin role. On this view, the filter bar shows an owner filter and a full text search over releases.
- **Project and System Settings**: Accessible via the Main Menu in the left sidebar, provides project-scoped or system wide settings.

<img src="screenshots/board.png" alt="Kanban Board">

## Projects

Projects group issues into separate workstreams or areas of responsibility. Each issue belongs to exactly one project. A **default project** (id=1) is always present and cannot be deleted.

Use the **project selector** at the top of the interface to switch between projects. The board, backlog, planning sidebar, and releases view always reflect the currently selected project.

Some properties are project-scoped, meaning they only exist within a specific project:
- **Labels** are defined per project in the Project Settings view.
- **Releases** are created per project in the Releases view.
- **Board columns** (status names) are configured per project in the Project Settings view.

When you reassign an existing issue to a different project, these project-scoped fields are automatically reset: 
- the label and release are cleared
- the status is set back to **Open**. 
A notification informs you about this when the change is saved. This ensures the issue does not carry references that are invalid in the new project.

Projects are created and managed by users with Sysadmin role in the System Settings view.

## Managing Issues

### What is an issue?

An issue is a discrete unit of work that tracks a specific task, bug, or requirement from inception to completion. It serves as a centralized record containing essential details like priority, assignee, and status to ensure team alignment. Ultimately, issues function as the fundamental building blocks for collaboration in an agile team, allowing for well balancing the work and guaranteeing an optimal flow in the team.

### Status and Lifecycle of an Issue
The scheme is borrowed from the way how Jira handles issues, but simplified. The board column names are configurable per project in the Project Settings view.
- An issue can have one of the following statuses: **OPEN, TODO, the max. 4 configured board columns (default: PENDING, WORKING), DONE, ARCHIVED**. 
- When an issue is created, it gets normally the **status OPEN and is placed in the Backlog**.
- The Backlog view allows to organize the backlog (see below) and to **move selected issues from the Backlog to the current board** by changing the status from OPEN to TODO. 
- On the Board, **only issues with status TODO, the max. 4 configured board columns, and DONE are shown**. Drag the issues from left to right according to the progress of work.
- There will be a time, when too many issues are piling up in the DONE column. Then it's time to archive them. This is done in the **Archive view** (see below), where you can drag selected issues from the DONE to the ARCHIVE area. Issues can also be archived in the issue details view.
- When an issue is **archived**, it's still there but **can't be edited anymore**. Users owning the Admin or Sysadmin role can Unarchive issues in special cases.
- Issue states are assigned to the following categories. These categories are used to show the progress in the releases view:
  * Not Started: Open, Todo
  * In Progress: Max. 4 configurable columns (default: Pending, Working)
  * Done: Done, Archived

### Creating Issues
Click the **New Issue** button (plus sign) in the main menu to create a new issue. Each issue contains:
- **Title**: A short summary of the task.
- **Description**: A rich Markdown editor where you can write detailed specifications, embed links, or use formatting. It also supports live preview. HTML tags are not allowed: a new issue with text like `<name>` cannot be saved ("Description contains unsupported HTML tags."), and when editing an existing issue the tag is saved but not shown. To write such text, put it in backticks (`` `<name>` ``) or in a code block.

The length of the title (100 chars) and description text (5000 chars) is limited. There is a counter showing the remaining characters in the bottom right corner of the text fields.
Some more fields can be set here, but are optional and can be adapted at any time later, when editing an issue. 
Click on **Save** to create the issue. There will be a green notification toast showing the id of the created issue. If you have not explicitly adapted the Status field, the issue gets the **status OPEN and is therefore placed in the Backlog**. If you want to have the issue on the board right from the start, then assign an appropriate status during issue creation.

<img src="screenshots/issue.png" alt="Issue Details" width="900">

### Editing Issues
Click on an issue card to view and adapt details. The address of the opened issue can be shared as a link, or copied without opening the issue via **Copy issue link** in the context menu of the card (right-click). Back closes the issue, after asking if unsaved text would be lost. In addition to title and description, there are these properties available:
- **Status**: The current status of the issue (OPEN, TODO, the configured board column names, DONE). The ARCHIVED status can only be entered in the Archive view or when clicking the "Archive Issue" button.
- **Planned Date(s)**: Here you can assign one or more dates when you intend to work on this issue or define a follow-up date. If set, then the issue is placed in the planning sidebar. As an alternative, the planned date can be set by dragging the issue card on the board onto one of the days in the planning sidebar.
- **Deadline**: Here you can assign a deadline for the issue. If set, then the issue is considered in the planning sidebar. See the Planning section below for more details.
- **Assignee**: At least when the issue arrives on the board, it should get an Assignee. The Assignee user is responsible for the issue. Select one of the configured users. The assignee is shown on the cards with a user badge, built from the first letters of the first and last name. 
- **Priority**: This sets an urgency level for the issue. We only support two levels: **Normal** and **High**. It's fairly useless to have more levels. Usually, teams are only able to cope with these two levels. Issues with High priority are red colored on the board. 
- **Label**: If labels have been created in the Project Settings view, you can assign them to the issue here. This leads to a colored label badge on the issues card and can be used too as filter criteria. Use labels to either define issue types (story, bug, question etc.) or to separate different topics or domains (UI, backend, refactor ...).
- **Tasks**: Here you can define subtasks for the issue. See the Tasks section below for more details.

See [this article](https://medium.com/@pwurbs/issue-attributes-what-you-actually-need-6068e5b74d4b), why only these issue attributes are provided.

In the bottom right corner there is information when and by whom the issue was created and lastly updated. The user is indicated using the users badge. These fields are automatically filled and can't be edited.

The Issue details view is closed by clicking the DONE button at the bottom of the view. If the description, a comment or the new-task field holds unsaved text, you are asked whether to save it before the view closes. All other fields are saved automatically.

To refer to another issue in the description or a comment, write its number with a hash, e.g. `#123`, or paste it via **Copy issue ID** in the context menu of its card. It shows as a link that opens the issue in a new tab, and pointing at it shows the issue's title. A pasted link to an issue, e.g. from **Copy issue link**, shows as `#123` too, but only in the view: in the editor it stays the full link.

`#123` stays plain text inside code, inside the text of a link, and directly after a letter, a digit or `/`. To write it without a link, put a backslash in front: `\#123`.

In the description and in comments, Ctrl+Enter (Cmd+Enter on macOS) saves and Escape cancels. If you changed the text, you are asked first. In the title and in task titles, Enter saves and Escape cancels. While a field is being saved, it is greyed out.

Additionally, users owning the Admin or Sysadmin role can archive or delete the issue by clicking the Archive or Delete button at the bottom of the view. Admins can also **move an issue to a different project** by changing the project in the issue details view. Moving an issue resets its label, release, and status to Open.

### Tasks
We decided against treating (sub)tasks as separate issues like it's done in Jira. We think, that actual (sub)tasks belong fixed to an issue and are just a checklist of things to do. This helps to break issues down into smaller, checkable items.
As a consequence, tasks can only be managed as part of an issue and owns these properties:
- **Title**: A short summary of the task (max. 100 chars).
- **Deadline**: You can optionally assign a deadline only for one task. If set, then the task is considered in the planning sidebar too. See the Planning section below for more details.
- **Done**: If checked, the task is considered done. A done task is never late, even if its deadline has passed.

Tasks can also be deleted by clicking the cross icon in the task card. This action can't be undone. Sometimes it's better to delete to clean a long list of already done tasks.

The number of tasks is shown on the Issue card in the Board view. When you hover over this number, then the tasks including possible deadline are listed in a popup. Late task deadlines are red, as in the issue details view.

### Activity
Below the Tasks list, every issue has an Activity area with two tabs: **Comments** and **History**.

**Comments** let you and your team leave notes on an issue — a quick question, a status update, a decision. Write your comment in the text box (max. 1000 chars) using simple Markdown like in the issue description. Each comment shows who wrote it and when. You can edit or delete your own comments afterward; users with the Admin or Sysadmin role can edit or delete *any* comment, e.g. to correct a typo or remove an inappropriate note on behalf of a teammate who's unavailable. Comments are ordered oldest first, so the conversation reads top to bottom like a chat. The comment box is hidden on archived issues — archived issues are read-only.

**History** is an automatic, read-only audit trail of everything that happened to the issue: creation, every field you edit (status, priority, deadline, assignee, label, release, title, description), archiving/unarchiving, moving to another project, and task changes (added, completed, reopened, renamed, deleted). Each entry shows who did it and when, oldest first. Unlike comments, history entries can't be edited or deleted by anyone — it's a permanent record of what happened.

## Planning Sidebar

<img src="screenshots/planning.png" alt="Planning Sidebar" width="300" align="right" style="margin-left: 20px; margin-bottom: 20px;">

We are pretty proud to present the **Planning feature**. It bridges the gap between structured Kanban management and daily planning. Tools like Jira are very good in Kanban, but we always missed an integrated schedule management. Yes, there are deadlines in Jira, but they are not really used to plan the work. When you ask yourself or want to know when someone specifically plans to work on an issue, there is no answer or transparency given by the tool. So, the tool doesn't really support the day-to-day planning or helping you individually to organize your day or week. 

To bridge this gap, wuFlow features a simple, but effective planning view, which is visible together with the Kanban board. 
To use it effectively it is crucial to understand the difference between a **Deadline** and a **Planned Date**.
- A **Deadline** is a hard date, when an issue or a task must be completed. 
- A **Planned Date** is a date, when you intend to work on an issue or want to define a follow-up date (reminder).

Both properties can be used **independently of each other**. So you can have an issue with a deadline but no planned date, or a planned date but no deadline.
Deadlines can be assigned to issues and/or tasks. But **planned dates can only be assigned to issues**.

**How is it done:**
- Start to think over, **when you intend to work on an issue or want to define a reminder**. Then drag and drop the issue card to a **specific day in the planning sidebar**. If you plan for several days, then drag and drop several times to different days. You can also assign planned dates in the Edit issue view.
- When you want to **change your plan**, simply drag and drop the issue card to a different day.
- If you want to **remove an issue from the plan**, then click the red cross in the planning item.

**What else is shown here:**
- In the **Unplanned Deadlines** box at top of the Planning Sidebar, you see all issues with a deadline that **are not planned yet**. This is a kind of warning, that you should plan these issues.
- Unplanned issues due 10+ days away are **hidden behind an expandable item**. This shall avoid too much noise in the Unplanned Deadlines box, especially if the due dates are far in the future.
- **Issue or Task deadlines** are shown in the planning item and on the issue cards (Board, My Work, Backlog). In case of multiple deadlines per issue (its own deadline and those of its open tasks), only the **earliest deadline** is shown. Its tooltip says whether it is the issue deadline or a task deadline.
- The deadline is **red-colored** when it is **overdue**, when it is **later than the release date** of the issue's release, or when the **planned date is later than the deadline**. The tooltip then also names the reason. Deadlines on the cards follow the same rules, except for the planned date.
- **Planned items in the past** are shown in a dedicated box "Past Planning". You should **delete these entries or move them to another day**.
- Issues with status **Done** remain visible in the planning sidebar but are shown **faded with a strikethrough title**, so you can still see what was accomplished without the entry cluttering your active plan. Use the red cross to remove them once you no longer need them.
- Issues **planned 10 or more days in the future** are collected in a box "Future Planning" at the bottom of the Planning Sidebar.
- There is a **mutual highlighting** when hovering over a planning item or an issue on the board.

The planning sidebar next to the board is the **team view of the selected project**: it shows the plan of everyone working in this project. If there are many users active on the board, its entries could be overwhelming. In that case, you can filter it to show only your issues: when you select your name in the filter box, only your issues of this project are considered. For **your personal plan across all projects**, use the [My Work view](#the-my-work-view).
<br clear="right">

## The My Work View

My Work shows all active issues assigned to you, from **all projects**, in one place. You don't need to switch projects or set the assignee filter. Open it with the topmost entry of the main menu.

<img src="screenshots/my-work.png" alt="My Work" width="1000">

- **Columns**: Not Started (Todo), In Progress (all stages between Todo and Done) and Done. Open (backlog) and archived issues are not shown.
- **Project lanes**: each project with active issues of yours has its own row. The project name stands on the line above its row. Click it to open the project's board. The rows are sorted by these rules, each one deciding only between projects that are equal in the ones before it:
  1. Projects with high priority issues come first, the one whose high priority issue is due soonest at the top.
  2. Then the project with more high priority issues.
  3. Then the project whose issue is due soonest, of any priority.
  4. Then the project with more issues.
  5. Then the project name.

  Only issues in Not Started and In Progress count, not those in Done. Overdue counts as due soonest. A deadline counts only if it is overdue or at most 10 days away, the same limit as in the Unplanned Deadlines box. A deadline further away counts like none. An issue is due at its own deadline or at the deadline of an open task, whichever is earlier. Planned dates do not count.
- **Cards** look like on the board, without the assignee (they are all yours) and without the release. For In Progress, a card shows the column the issue is in within its project (e.g. Testing), because In Progress combines several board columns.
- **Order**: within a project, the cards keep the order of the project's board, so you arrange them there. For In Progress, the issues closest to Done come first, following the Kanban principle "walk the board from right to left": finish work before starting new work. Within the same column, the board order applies.
- **Editing**: click a card or a planning item to open the issue. Its fields offer the options of the issue's own project, and changes are saved to that project. My Work updates when you close the issue. Cards cannot be dragged here: change the status in the issue, or use the project's board.
- **Planning**: the planning on the right works like the planning sidebar of the board, but shows your issues of all projects, each with its project name. It is read-only: plan issues in the issue itself or on the project's board.
- **Filter**: the top bar shows the priority filter and the text filter. Both work like on the board (the text filter checks issue number, title and description) and filter the cards and the planning. Projects without a matching issue disappear. The other filters belong to a single project and are not offered here.

## The Backlog View

<img src="screenshots/backlog.png" alt="Backlog Management" width="1000">

According to the issue lifecycle above, the backlog is usually the starting point for all issues. Here, all ideas, planned topics, issues not yet ready to work etc. are collected in the backlog. 
To keep the board clean, only issues ready to work on should be on the board. INVEST is a checklist often used to determine if a user story meets the DoR (Definition of Ready) criteria:
- **I**ndependent
- **N**egotiable
- **V**aluable
- **E**stimable
- **S**mall
- **T**estable

Use the Backlog view to review your backlog and plan your work. Usually, a "Backlog Grooming" is held in the team to review the backlog, discuss and decide about priority and readiness for the board. 
On the Backlog view, you can:
- **Create new issues** by clicking the "New Issue" button.
- **Adapt Priority** by changing the order of the issues.
- **Move issues** from the backlog to the board by dragging them to the TODO area. This makes them visible in the TODO column of the Board.
- **Filter issues** by label, priority, assignee, releases or text search.
- **Assign issues to Releases** by dragging them to one of the open release cards.

## The Archive View

<img src="screenshots/archive.png" alt="Archive" width="1000">

Once an issue is completed (DONE status) and no longer needed on the board, you can archive it. This hides the issue from the active views while keeping it stored for future reference. Archived issues are not deleted; they can be reviewed, searched, or even restored to the board at any time.
The Archive View is similar to the Backlog View, but the other way round: Issue to be archived are moved from top (DONE area) to bottom (ARCHIVE area). By this, the issue vanishes from the board and is instead visible in the Archive area, sorted and grouped per month of archiving.
Archiving a bunch of DONE issues could be done along with a kind of a review process in the team or celebrating the completion of a project or milestone. 
Archived issues are read-only. Users owning the Admin or Sysadmin role are entitled to **restore** archived issues to the board. This is done by clicking the "Restore" button in the Issue details view.

## The Releases View

<img src="screenshots/releases.png" alt="Releases" width="1000">

Releases let you group issues into named, time-boxed deliveries and track their progress. The Releases view is accessible from the main menu and shows open releases at the top and closed (published) releases below a divider.

### Release Properties
Each release has:
- **Name**: A short identifier for the release (max 20 characters, required).
- **Description**: An optional plain-text summary (max 200 characters).
- **Start Date**: Optional planned start of the release cycle.
- **Release Date**: Optional planned delivery date. Must not be before the start date.
- **Owner**: An optional user responsible for the release. Shown as a user badge on the release card.

### The Release Card
Each release is represented as a card in the list showing the release name, optional start and release dates, the owner badge (if set), and key progress information: the number of done vs. total assigned issues and a tri-state progress bar that visualises all three status categories — green for done, blue for issues actively being worked on (any configured stage column), and grey for issues not yet started. Clicking on the card itself opens the release details modal, where the release properties can be viewed and edited (Admin/Sysadmin only) and the full list of assigned issues with their current statuses is shown. The card also provides two action buttons: a **Board** button that navigates directly to the board filtered by that release, and a **Release** button to publish the release (Admin/Sysadmin only).

### Managing Releases

<img src="screenshots/release-details.png" alt="Release Details" width="300" align="right" style="margin-left: 20px; margin-bottom: 20px;">

Users with Admin or Sysadmin role can:
- **Create** a release by clicking **+ Create Release** in the Open Releases section.
- **View and Edit** an open release by clicking on its card. This opens the release details view including an overview of assigned issues and their status.
- **Delete** a release via the release details view — this unlinks issues from the release but does not delete them.
- **Publish** a release via the **Release** button in the release list. A confirmation dialog appears showing a summary of the assigned issues and their statuses, an option to archive all Done issues as part of the release, and requires explicit confirmation before proceeding.
- **Reopen** a closed release via the **Reopen** button in the release details view. Issues archived during publishing are not automatically unarchived.

### Assigning Issues to a Release
Issues can be assigned to a release in the issue details modal (the **Release** field). When assigned, the issue card on the board shows a release badge with the release name, making it easy to see at a glance which delivery an issue belongs to.

### Filtering Releases
The filter bar adapts when you switch to the Releases view:
- **Owner filter**: Filter by your own releases, unassigned releases, or a specific user.
- **Release search**: A text search field that filters releases by name or description in real time.

## The Project Settings View

<img src="screenshots/project-settings.png" alt="Project Settings" width="700">

The Project Settings View is available for users with Admin or Sysadmin role. It allows managing **board columns** and **labels** for the currently selected project. Switch between projects using the project selector at the top of the view to manage settings per project.

### Board Columns
Board columns can be configured per project. The board has two fixed columns (Todo and Done) and up to four configurable middle columns (Stage1–Stage4). By default, Stage1 is named "Pending" and Stage2 is named "Working"; Stage3 and Stage4 are empty (hidden).

In the Board Columns section you see six boxes side by side representing the full column layout. The Todo and Done boxes are fixed (greyed out). The four middle boxes each have an editable name field:
- **Active column**: has a non-empty name — the column is visible on the board and in the issue status dropdown.
- **Inactive column**: empty name — the column is hidden on the board. Issues already assigned to that status are preserved but not visible until the column is re-enabled.

Rules for column names: letters (including umlauts and accented letters), digits, single spaces and hyphens between them only, max 15 characters. Empty = hidden.

Click **Save Columns** to apply the changes. The board updates immediately. If a column being deactivated still has issues, a confirmation dialog warns you before saving.

### Labels
Labels are scoped to a project. Create labels which can be used in issues to categorize and color-code them. The label name is limited to 15 characters and the color is randomly assigned. Labels can't be edited, only deletion is possible.

## The System Settings View

<img src="screenshots/system-settings.png" alt="System Settings" width="700">

The System Settings View is only available for users with Sysadmin role and allows to configure **projects** and **users**.

### Projects
Projects can be managed here:
- **Create** a new project by entering a name (max 15 characters) and an optional description (max 100 characters), then click "Save".
- **Rename or update** a project by clicking on it, changing the values, and saving. The project name must be unique.
- **Delete** a project by clicking "Delete". Deletion is only possible if no issues are currently assigned to that project. The default project cannot be deleted.

### Users
Users can be created, adapted, deactivated or deleted here. 
- When you **create a new user**, enter the properties, assign a role, set an initial password and click "Save". Then the user can log in using Email and password and should then be requested to set an own password. 
- To **adapt an existing user**, click on the user in the list, adapt what you want, and click "Save". Here, a sysadmin can re-define a new password for a user, when e.g. a user has forgotten their password.
- Changing a user's password, email, active state or promoting their role asks you to confirm with your own password. The affected user is then signed out of all sessions within max 15 minutes.
- To **deactivate a user**, click on the user in the list and click "Deactivate". This is useful when a user is no longer active in the team or organization. Deactivated users can't log in and are not visible in the user list to be assigned for issues.
- To **delete a user**, click on the user in the list, click "Delete" and confirm with your own password. Issues assigned to them become unassigned, which each issue's history shows. Releases they own lose their owner, and their comments show "Unknown user". This cannot be undone. You can't delete your own account. If the user may still be logged in, deactivate them first, so they are signed out before the deletion.

## User Roles
When a new user is created a role is assigned. Three roles are available, ordered from least to most privileged:
It is a conscious decision, that every user can see all issues and tasks to support transparency and easy collaboration. Maybe we add a feature to create "private" issues in the future.

| Action | User | Admin | Sysadmin |
| :--- | :---: | :---: | :---: |
| View issues & tasks | ✓ | ✓ | ✓ |
| Create / edit issues | ✓ | ✓ | ✓ |
| Create / edit / delete tasks | ✓ | ✓ | ✓ |
| View issue history & comments | ✓ | ✓ | ✓ |
| Add a comment | ✓ | ✓ | ✓ |
| Edit / delete own comment | ✓ | ✓ | ✓ |
| Edit / delete any comment | — | ✓ | ✓ |
| View labels, users & projects | ✓ | ✓ | ✓ |
| Archive an issue | — | ✓ | ✓ |
| Unarchive an issue | — | ✓ | ✓ |
| Move an issue to another project | — | ✓ | ✓ |
| Delete an issue | — | ✓ | ✓ |
| Create / delete labels | — | ✓ | ✓ |
| Configure board columns | — | ✓ | ✓ |
| Access Project Settings view | — | ✓ | ✓ |
| List releases | ✓ | ✓ | ✓ |
| View a single release | ✓ | ✓ | ✓ |
| Create / edit / delete releases | — | ✓ | ✓ |
| Publish / reopen a release | — | ✓ | ✓ |
| Create / edit / deactivate / delete users | — | — | ✓ |
| Create / update / delete projects | — | — | ✓ |
| Access System Settings view | — | — | ✓ |
