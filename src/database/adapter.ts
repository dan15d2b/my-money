import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import initSqlJs, { type Database as SqlJsDatabase, type SqlValue } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { getOrCreateAndroidKeystoreSecret } from '../security/keystore';
import schemaSql from './schema.sql?raw';

export type SqlParam = string | number | null;
export type SqlRow = Record<string, SqlValue>;
export type DatabaseDriverName = 'web-sqljs-indexeddb' | 'native-sqlite';

export interface SqlStatement {
  sql: string;
  params?: SqlParam[];
}

export interface DatabaseAdapter {
  init(): Promise<void>;
  query<T extends SqlRow = SqlRow>(sql: string, params?: SqlParam[]): Promise<T[]>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  executeBatch(statements: SqlStatement[]): Promise<void>;
  getDriverName(): DatabaseDriverName;
}

const IDB_NAME = 'what_money_local_db';
const IDB_STORE = 'sqlite_snapshots';
const IDB_KEY = 'main';
const NATIVE_DB_NAME = 'what_money';

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Erro ao abrir IndexedDB'));
  });
}

async function loadSnapshotFromIndexedDb(): Promise<Uint8Array | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return null;
  }
  const db = await openIndexedDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(IDB_KEY);
    req.onsuccess = () => {
      const result = req.result;
      db.close();
      if (result instanceof Uint8Array) {
        resolve(result);
      } else if (result instanceof ArrayBuffer) {
        resolve(new Uint8Array(result));
      } else {
        resolve(null);
      }
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Erro ao ler snapshot do IndexedDB'));
    };
  });
}

async function saveSnapshotToIndexedDb(bytes: Uint8Array): Promise<void> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return;
  }
  const db = await openIndexedDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.put(bytes, IDB_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Erro ao gravar snapshot no IndexedDB'));
    };
  });
}

class WebSqlJsAdapter implements DatabaseAdapter {
  private db: SqlJsDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  getDriverName(): DatabaseDriverName {
    return 'web-sqljs-indexeddb';
  }

  async init(): Promise<void> {
    if (this.db) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const SQL = await initSqlJs({
        locateFile: () => sqlWasmUrl,
      });

      const savedBytes = await loadSnapshotFromIndexedDb();
      this.db = savedBytes ? new SQL.Database(savedBytes) : new SQL.Database();
      this.db.run(schemaSql);

      if (!savedBytes) {
        await this.persist();
      }
    })();

    return this.initPromise;
  }

  private getDbOrThrow(): SqlJsDatabase {
    if (!this.db) {
      throw new Error('DatabaseAdapter ainda não foi inicializado. Chame init() primeiro.');
    }
    return this.db;
  }

  private async persist(): Promise<void> {
    const db = this.getDbOrThrow();
    const bytes = db.export();
    await saveSnapshotToIndexedDb(bytes);
  }

  async query<T extends SqlRow = SqlRow>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T[]> {
    await this.init();
    const db = this.getDbOrThrow();
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
    await this.init();
    const db = this.getDbOrThrow();
    db.run(sql, params);
    const changes = db.getRowsModified();
    await this.persist();
    return { changes };
  }

  async executeBatch(statements: SqlStatement[]): Promise<void> {
    await this.init();
    const db = this.getDbOrThrow();
    db.run('BEGIN TRANSACTION;');
    try {
      for (const item of statements) {
        db.run(item.sql, item.params ?? []);
      }
      db.run('COMMIT;');
    } catch (error) {
      db.run('ROLLBACK;');
      throw error;
    }
    await this.persist();
  }
}

class NativeCapacitorSqliteAdapter implements DatabaseAdapter {
  private sqlite = new SQLiteConnection(CapacitorSQLite);
  private connection: SQLiteDBConnection | null = null;
  private initPromise: Promise<void> | null = null;

  getDriverName(): DatabaseDriverName {
    return 'native-sqlite';
  }

  async init(): Promise<void> {
    if (this.connection) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      // Ativa criptografia SQLCipher (AES-256) com chave armazenada exclusivamente no Android Keystore
      const secret = await getOrCreateAndroidKeystoreSecret();
      const useEncryption = Boolean(secret);

      if (secret) {
        const stored = (await this.sqlite.isSecretStored()).result;
        if (!stored) {
          await this.sqlite.setEncryptionSecret(secret);
        }
      }

      const isConsistent = (await this.sqlite.checkConnectionsConsistency()).result;
      const isConn = (await this.sqlite.isConnection(NATIVE_DB_NAME, false)).result;

      if (isConsistent && isConn) {
        this.connection = await this.sqlite.retrieveConnection(NATIVE_DB_NAME, false);
      } else {
        this.connection = await this.sqlite.createConnection(
          NATIVE_DB_NAME,
          useEncryption,
          useEncryption ? 'secret' : 'no-encryption',
          1,
          false,
        );
      }

      await this.connection.open();
      await this.connection.execute(schemaSql);
    })();

    return this.initPromise;
  }

  private getConnOrThrow(): SQLiteDBConnection {
    if (!this.connection) {
      throw new Error('Conexão SQLite nativa não inicializada.');
    }
    return this.connection;
  }

  async query<T extends SqlRow = SqlRow>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T[]> {
    await this.init();
    const conn = this.getConnOrThrow();
    const res = await conn.query(sql, params);
    return (res.values ?? []) as T[];
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
    await this.init();
    const conn = this.getConnOrThrow();
    const res = await conn.run(sql, params);
    return { changes: res.changes?.changes ?? 0 };
  }

  async executeBatch(statements: SqlStatement[]): Promise<void> {
    await this.init();
    const conn = this.getConnOrThrow();
    const set = statements.map((item) => ({
      statement: item.sql,
      values: item.params ?? [],
    }));
    await conn.executeSet(set, true);
  }
}

let singletonAdapter: DatabaseAdapter | null = null;

export function getDatabaseAdapter(): DatabaseAdapter {
  if (!singletonAdapter) {
    singletonAdapter = Capacitor.isNativePlatform()
      ? new NativeCapacitorSqliteAdapter()
      : new WebSqlJsAdapter();
  }
  return singletonAdapter;
}
