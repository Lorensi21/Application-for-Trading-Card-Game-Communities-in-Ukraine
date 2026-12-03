import type { AdminLevel, RoleType, UserRecord } from '../domain/types';
import { iso } from '../utils/money';
import type { Db } from '../utils/transaction';

type UserRow = {
  id: string;
  email: string;
  created_at: Date;
  password_hash: string;
  role_type: RoleType;
  is_banned: boolean;
  user_name: string | null;
  total_sales_count: number;
  admin_level: AdminLevel | null;
};

function mapUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    passwordHash: row.password_hash,
    roleType: row.role_type,
    isBanned: row.is_banned,
    userName: row.user_name,
    totalSalesCount: row.total_sales_count,
    adminLevel: row.admin_level,
  };
}

const USER_COLUMNS = `
  id, email, created_at, password_hash, role_type, is_banned, user_name, total_sales_count, admin_level
`;

export async function findUserById(db: Db, id: string): Promise<UserRecord | null> {
  const { rows } = await db.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function findUserByEmail(db: Db, email: string): Promise<UserRecord | null> {
  const { rows } = await db.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [email]);
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function findUserByName(db: Db, userName: string): Promise<UserRecord | null> {
  const { rows } = await db.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE user_name = $1`, [userName]);
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function insertUser(
  db: Db,
  input: {
    email: string;
    passwordHash: string;
    userName: string;
    roleType: RoleType;
    adminLevel: AdminLevel | null;
  },
): Promise<UserRecord> {
  const { rows } = await db.query<UserRow>(
    `INSERT INTO users (email, password_hash, role_type, user_name, admin_level)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${USER_COLUMNS}`,
    [input.email, input.passwordHash, input.roleType, input.userName, input.adminLevel],
  );
  return mapUser(rows[0]);
}

export async function updateUserEmail(db: Db, id: string, email: string): Promise<UserRecord | null> {
  const { rows } = await db.query<UserRow>(
    `UPDATE users SET email = $2 WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [id, email],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function setUserBanned(db: Db, id: string, isBanned: boolean): Promise<UserRecord | null> {
  const { rows } = await db.query<UserRow>(
    `UPDATE users SET is_banned = $2 WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [id, isBanned],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function incrementSalesCount(db: Db, id: string): Promise<void> {
  await db.query(`UPDATE users SET total_sales_count = total_sales_count + 1 WHERE id = $1`, [id]);
}

export async function listUsers(db: Db): Promise<UserRecord[]> {
  const { rows } = await db.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users ORDER BY created_at DESC LIMIT 200`,
  );
  return rows.map(mapUser);
}

export function publicUser(user: UserRecord) {
  return {
    id: user.id,
    email: user.email,
    createdAt: user.createdAt,
    roleType: user.roleType,
    isBanned: user.isBanned,
    userName: user.userName,
    totalSalesCount: user.totalSalesCount,
    adminLevel: user.adminLevel,
  };
}
