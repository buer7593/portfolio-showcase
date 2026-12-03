import Database from "better-sqlite3";

class DatabaseSync {
  constructor(filename, options = {}) {
    const readOnly = Boolean(options.readOnly);
    return new Database(filename, {
      readonly: readOnly,
      fileMustExist: readOnly
    });
  }
}

export { DatabaseSync };
