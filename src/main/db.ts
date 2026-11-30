import { DatabaseSync } from 'node:sqlite';

/**
 * Schema migrations, in order. The database keeps the number of the last one
 * applied, and the app takes a backup before applying any new ones (spec 06).
 * Never edit a migration that has shipped; add a new one instead.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    customer TEXT NOT NULL DEFAULT '',
    original_languages TEXT NOT NULL,   -- JSON array of language codes
    working_language TEXT NOT NULL,
    views TEXT NOT NULL,                -- JSON object: view key -> shown
    due_soon_days INTEGER NOT NULL DEFAULT 7,
    created_at TEXT NOT NULL
  );
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    customer_id TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'hand',
    language TEXT NOT NULL,
    title_original TEXT NOT NULL,
    title_translation TEXT NOT NULL DEFAULT '',
    description_original TEXT NOT NULL DEFAULT '',
    description_translation TEXT NOT NULL DEFAULT '',
    translation_state TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    priority TEXT NOT NULL,
    priority_override TEXT,
    labels TEXT NOT NULL DEFAULT '[]',  -- JSON array
    assignee TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    remarks TEXT NOT NULL DEFAULT '',
    planned_start TEXT, planned_end TEXT, actual_start TEXT, actual_end TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    next_action TEXT NOT NULL DEFAULT '',
    next_action_date TEXT,
    -- the current situation, carried forward from the newest situation update
    handled_by TEXT NOT NULL DEFAULT '',
    doing_now TEXT NOT NULL DEFAULT '',
    waiting_on TEXT NOT NULL DEFAULT 'Nobody',
    next_step TEXT NOT NULL DEFAULT '',
    next_date TEXT,
    as_of TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX tasks_project ON tasks(project_id);
  CREATE TABLE situation_updates (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    handled_by TEXT NOT NULL, doing_now TEXT NOT NULL, waiting_on TEXT NOT NULL,
    next_step TEXT NOT NULL, next_date TEXT, as_of TEXT NOT NULL
  );
  CREATE TABLE difficulties (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    raised_on TEXT NOT NULL,
    resolver TEXT NOT NULL DEFAULT '',
    open INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE activity (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL
  );
  CREATE INDEX activity_task ON activity(task_id, at);
  `,
  // 2: linked source files (spec 04)
  `
  CREATE TABLE source_files (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,                 -- the file, or the folder for a name pattern
    pattern TEXT,                       -- such as WBS_*.xlsx; the newest match is read
    current_file TEXT NOT NULL,         -- the file read last
    format TEXT NOT NULL,               -- JSON FileFormat
    main_language TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime_ms REAL NOT NULL,
    last_read_at TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'ok',   -- ok, changed, missing, unavailable, unreadable
    state_detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE file_versions (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES source_files(id) ON DELETE CASCADE,
    read_at TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    file_name TEXT NOT NULL
  );
  ALTER TABLE tasks ADD COLUMN source_file_id TEXT REFERENCES source_files(id) ON DELETE SET NULL;
  ALTER TABLE tasks ADD COLUMN sheet_row INTEGER;
  ALTER TABLE tasks ADD COLUMN file_state TEXT NOT NULL DEFAULT 'hand';
  ALTER TABLE tasks ADD COLUMN status_word TEXT NOT NULL DEFAULT '';
  ALTER TABLE tasks ADD COLUMN priority_word TEXT NOT NULL DEFAULT '';
  ALTER TABLE tasks ADD COLUMN extra TEXT NOT NULL DEFAULT '{}';
  -- the row as last read from the file, so file changes can be told from the owner's edits
  ALTER TABLE tasks ADD COLUMN file_row TEXT;
  CREATE INDEX tasks_source ON tasks(source_file_id);
  `,
  // 3: the project glossary (spec 02)
  `
  CREATE TABLE glossary_terms (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    term TEXT NOT NULL,
    translation TEXT NOT NULL,
    language TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX glossary_project ON glossary_terms(project_id);
  `,
  // 4: what each import changed, for the dashboard
  `
  ALTER TABLE file_versions ADD COLUMN summary TEXT;
  `,
  // 5: publishing to the shared folder (spec 05)
  `
  ALTER TABLE projects ADD COLUMN publish_folder TEXT;
  ALTER TABLE projects ADD COLUMN publish_notes INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE publish_records (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    folder TEXT NOT NULL,
    files TEXT NOT NULL               -- JSON: file name -> SHA-256
  );
  CREATE INDEX publish_project ON publish_records(project_id, at);
  `,
  // 6: what was last written to the owner's copy, per task and field (spec 04)
  `
  ALTER TABLE tasks ADD COLUMN written TEXT NOT NULL DEFAULT '{}';
  `,
  // 7: the Tasks table's columns, sort and filters per project (spec 03)
  `
  ALTER TABLE projects ADD COLUMN table_settings TEXT;
  `,
  // 8: app settings (spec 03), as keys and JSON values
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 9: the people list per project (spec 02)
  `
  CREATE TABLE people (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    side TEXT NOT NULL DEFAULT 'customer',
    spellings TEXT NOT NULL DEFAULT '[]',  -- JSON array
    created_at TEXT NOT NULL
  );
  CREATE INDEX people_project ON people(project_id);
  `,
  // 10: report date format, and the owner's text translated into the file's language (spec 05)
  `
  ALTER TABLE projects ADD COLUMN date_format TEXT NOT NULL DEFAULT 'YYYY/MM/DD';
  CREATE TABLE owner_translations (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    field TEXT NOT NULL,          -- summary, doingNow, nextStep or difficulty:<id>
    language TEXT NOT NULL,
    source TEXT NOT NULL,         -- the text that was translated; a changed text needs a new translation
    text TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (task_id, field, language)
  );
  `,
  // 11: links kept with a task (spec 02, owner fields)
  `
  ALTER TABLE tasks ADD COLUMN links TEXT NOT NULL DEFAULT '[]';
  `,
  // 12: a language the owner chose for a task (spec 02, Languages)
  `
  ALTER TABLE tasks ADD COLUMN language_set INTEGER NOT NULL DEFAULT 0;
  `,
  // 13: publish when the app closes, per project (spec 05)
  `
  ALTER TABLE projects ADD COLUMN publish_on_close INTEGER NOT NULL DEFAULT 0;
  `,
  // 14: the Board's own columns and hidden columns (spec 03, Board)
  `
  ALTER TABLE projects ADD COLUMN board TEXT;
  ALTER TABLE tasks ADD COLUMN board_column TEXT;
  `,
  // 15: whether the views show task numbers, per project
  `
  ALTER TABLE projects ADD COLUMN show_numbers INTEGER NOT NULL DEFAULT 1;
  `,
  // 16: rows of a linked file whose task the owner deleted, so a review does not offer them back unasked
  `
  CREATE TABLE deleted_rows (
    source_id TEXT NOT NULL REFERENCES source_files(id) ON DELETE CASCADE,
    customer_id TEXT NOT NULL,
    title TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (source_id, customer_id, title)
  );
  `,
  // 17: My tasks, the owner's own to-dos with reminders, not tied to a project
  `
  CREATE TABLE my_tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'todo',
    priority TEXT NOT NULL DEFAULT 'N',
    due_date TEXT,
    reminders INTEGER NOT NULL DEFAULT 1,
    last_reminder_key TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
  // 18: Notes, on their own or attached to a project; deleting the project keeps them
  `
  CREATE TABLE notes (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    favorite INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    viewed_at TEXT
  );
  CREATE INDEX notes_project ON notes(project_id);
  `,
  // 19: the Catalog: apps, files and folders the owner opens often
  `
  CREATE TABLE catalog_entries (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    note TEXT NOT NULL DEFAULT '',
    favorite INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL,
    last_opened TEXT
  );
  `,
  // 20: images pasted into notes (placed in the note text by id)
  `
  CREATE TABLE note_images (
    id TEXT PRIMARY KEY,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // 21: merging copies of a project. Each row keeps one id across all copies
  // (uid; when empty, the row's own id), and each .worksync file sent or
  // received is kept as the common starting point for the next merge.
  `
  ALTER TABLE projects ADD COLUMN uid TEXT;
  ALTER TABLE tasks ADD COLUMN uid TEXT;
  ALTER TABLE situation_updates ADD COLUMN uid TEXT;
  ALTER TABLE difficulties ADD COLUMN uid TEXT;
  ALTER TABLE activity ADD COLUMN uid TEXT;
  ALTER TABLE glossary_terms ADD COLUMN uid TEXT;
  ALTER TABLE people ADD COLUMN uid TEXT;
  ALTER TABLE notes ADD COLUMN uid TEXT;
  ALTER TABLE source_files ADD COLUMN uid TEXT;
  ALTER TABLE file_versions ADD COLUMN uid TEXT;
  CREATE TABLE merge_exchanges (
    id TEXT NOT NULL,               -- the exchange id written in the file
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    peer TEXT NOT NULL,             -- the other WorkSync ('' for a file sent)
    peer_name TEXT NOT NULL DEFAULT '',
    direction TEXT NOT NULL,        -- sent or got
    at TEXT NOT NULL,
    data TEXT NOT NULL,             -- the project as exchanged, by uid (JSON)
    PRIMARY KEY (id, project_id, direction)
  );
  CREATE INDEX merge_exchanges_project ON merge_exchanges(project_id, at);
  `,
  // 22: software releases per project, with the modules each delivers
  `
  ALTER TABLE projects ADD COLUMN release_lists TEXT;
  CREATE TABLE releases (
    id TEXT PRIMARY KEY,
    uid TEXT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    product TEXT NOT NULL DEFAULT '',
    target TEXT NOT NULL DEFAULT '',
    released_on TEXT,
    version TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'released',
    summary TEXT NOT NULL DEFAULT '',
    purpose TEXT NOT NULL DEFAULT '',
    changes TEXT NOT NULL DEFAULT '',
    verification TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX releases_project ON releases(project_id, released_on);
  CREATE TABLE release_modules (
    id TEXT PRIMARY KEY,
    uid TEXT,
    release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    destination TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT '',
    module TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    environment TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX release_modules_release ON release_modules(release_id, position);
  `,
  // 23: what each released file changed, the project's own file fields, and
  // the project's Excel template for the release export
  `
  ALTER TABLE release_modules ADD COLUMN changes TEXT NOT NULL DEFAULT '';
  ALTER TABLE release_modules ADD COLUMN purpose TEXT NOT NULL DEFAULT '';
  ALTER TABLE release_modules ADD COLUMN verification TEXT NOT NULL DEFAULT '';
  ALTER TABLE release_modules ADD COLUMN extra TEXT NOT NULL DEFAULT '{}';
  CREATE TABLE release_templates (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    data BLOB NOT NULL,
    chosen_at TEXT NOT NULL
  );
  `,
  // 24: project tasks (doc 10), discussion tickets with comments and files
  // (doc 09), and their history
  `
  CREATE TABLE project_tasks (
    id TEXT PRIMARY KEY,
    uid TEXT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    ticket_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    discussion_id TEXT,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    assignee TEXT NOT NULL DEFAULT '',
    due_date TEXT,
    priority TEXT NOT NULL DEFAULT 'N',
    status TEXT NOT NULL DEFAULT 'todo',
    reminders INTEGER NOT NULL DEFAULT 1,
    last_reminder_key TEXT,
    made_by TEXT NOT NULL DEFAULT '',
    done_by TEXT NOT NULL DEFAULT '',
    done_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX project_tasks_project ON project_tasks(project_id);
  CREATE TABLE discussions (
    id TEXT PRIMARY KEY,
    uid TEXT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    customer_id TEXT NOT NULL DEFAULT '',
    linked_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'open',
    labels TEXT NOT NULL DEFAULT '[]',
    watchers TEXT NOT NULL DEFAULT '[]',
    made_by TEXT NOT NULL DEFAULT '',
    summarized_at TEXT,
    summarized_upto TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX discussions_project ON discussions(project_id);
  CREATE TABLE comments (
    id TEXT PRIMARY KEY,
    uid TEXT,
    discussion_id TEXT NOT NULL REFERENCES discussions(id) ON DELETE CASCADE,
    parent_id TEXT,
    author TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    decision INTEGER NOT NULL DEFAULT 0,
    deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    edited_at TEXT
  );
  CREATE INDEX comments_discussion ON comments(discussion_id, created_at);
  CREATE TABLE attachments (
    id TEXT PRIMARY KEY,
    discussion_id TEXT NOT NULL REFERENCES discussions(id) ON DELETE CASCADE,
    comment_id TEXT,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    hash TEXT NOT NULL,
    data BLOB NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX attachments_discussion ON attachments(discussion_id);
  CREATE TABLE work_history (
    id TEXT PRIMARY KEY,
    uid TEXT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    at TEXT NOT NULL,
    by TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL
  );
  CREATE INDEX work_history_item ON work_history(item_id, at);
  `,
  // 25: shared workspaces (doc 08): the workspaces this PC is in, which
  // projects are shared, what was last synced of each row, and the notices
  `
  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    folder TEXT NOT NULL,
    pc_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'member',
    offline INTEGER NOT NULL DEFAULT 0,
    keys TEXT NOT NULL DEFAULT '{}',
    last_sync TEXT,
    last_error TEXT,
    joined_at TEXT NOT NULL
  );
  CREATE TABLE ws_projects (
    project_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    shared_at TEXT NOT NULL
  );
  CREATE TABLE ws_rows (
    project_id TEXT NOT NULL,
    tbl TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,
    clocks TEXT NOT NULL DEFAULT '{}',
    deleted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (project_id, tbl, id)
  );
  CREATE TABLE ws_cursors (
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    pc_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, project_id, pc_id)
  );
  CREATE TABLE ws_notices (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    project_id TEXT,
    item_id TEXT,
    at TEXT NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX ws_notices_at ON ws_notices(at);
  CREATE TABLE ws_outbox (
    n INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL,
    change TEXT NOT NULL
  );
  CREATE TABLE ws_pending (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    pc_id TEXT NOT NULL,
    change TEXT NOT NULL,
    at TEXT NOT NULL
  );
  `,
  // 26: project notes shared in a workspace, who links the customer's file,
  // the Trash for deleted tickets, and offline changes to settle
  `
  ALTER TABLE notes ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE notes ADD COLUMN shared_by TEXT NOT NULL DEFAULT '';
  ALTER TABLE projects ADD COLUMN file_keeper TEXT;
  CREATE TABLE trash (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    no TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    deleted_at TEXT NOT NULL,
    deleted_by TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL
  );
  CREATE INDEX trash_project ON trash(project_id, deleted_at);
  CREATE TABLE ws_conflicts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    tbl TEXT NOT NULL,
    row_id TEXT NOT NULL,
    field TEXT NOT NULL,
    mine TEXT,
    theirs TEXT,
    their_name TEXT NOT NULL DEFAULT '',
    at TEXT NOT NULL
  );
  `,
  // 27: recipes, AI requests written once with blanks (doc 12), and their last runs
  `
  CREATE TABLE recipes (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    blanks TEXT NOT NULL DEFAULT '[]',
    sections TEXT NOT NULL DEFAULT '[]',
    followups TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE recipe_runs (
    id TEXT PRIMARY KEY,
    recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    vals TEXT NOT NULL DEFAULT '{}',
    link TEXT,
    request TEXT NOT NULL DEFAULT '',
    answer TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX recipe_runs_recipe ON recipe_runs(recipe_id, at);
  `,
  // 28: what a recipe is for, kept to make or update it with AI (doc 12, 12)
  `
  ALTER TABLE recipes ADD COLUMN requirement TEXT NOT NULL DEFAULT '';
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

const userVersion = (db: DatabaseSync): number =>
  Number(
    (db.prepare('PRAGMA user_version').get() as { user_version: number })
      .user_version,
  );

/** Applies any migrations the database has not had yet. */
export function migrate(db: DatabaseSync): void {
  const from = userVersion(db);
  if (from > SCHEMA_VERSION) {
    throw new Error(
      `This data was saved by a newer version of WorkSync (database version ${from}). Use that version or newer.`,
    );
  }
  for (let v = from; v < SCHEMA_VERSION; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

export function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec(
    'PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;',
  );
  return db;
}

export { backupDaily } from './backups';
