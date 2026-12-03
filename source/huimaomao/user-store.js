import crypto from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "./sqlite.js";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);

function createUserStore({ dbPath, logger = console, reservedUsernames = [] } = {}) {
  if (!dbPath) throw new Error("User store requires dbPath");
  const reserved = new Set(
    (Array.isArray(reservedUsernames) ? reservedUsernames : [reservedUsernames])
      .map(normalizeUsername)
      .filter(Boolean)
  );
  let db = null;

  function requireDb() {
    if (!db) throw new Error("User store is not initialized");
    return db;
  }
  const teams = createTeamRepository({ requireDb, reserved });
  const developer = createDeveloperAccessRepository({requireDb});
  const lifecycle = createAccountLifecycleRepository({requireDb,reserved});

  return {
    teams,
    developer,
    lifecycle,
    uiPreferences(username){
      const row=requireDb().prepare('SELECT locale,revision,updatedAt FROM hmm_ui_preferences WHERE username=?').get(normalizeUsername(username));
      return row?{locale:row.locale,revision:row.revision,updatedAt:row.updatedAt}:{locale:'zh-CN',revision:0,updatedAt:null};
    },
    saveUiPreferences(username,body){
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['locale','expectedRevision'].includes(k))||!['zh-CN','en-US','ja-JP'].includes(body.locale)||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)throw statusError(422,'请选择支持的界面语言和有效修订');
      const key=normalizeUsername(username),database=requireDb();database.exec('BEGIN IMMEDIATE');
      try{const current=this.uiPreferences(key);if(current.locale===body.locale){database.exec('COMMIT');return {...current,reused:true};}if(current.revision!==body.expectedRevision)throw statusError(409,'语言设置已在其他页面更新，请刷新后重试');
        const next={locale:body.locale,revision:current.revision+1,updatedAt:new Date().toISOString()};database.prepare('INSERT INTO hmm_ui_preferences(username,locale,revision,updatedAt) VALUES(?,?,?,?) ON CONFLICT(username) DO UPDATE SET locale=excluded.locale,revision=excluded.revision,updatedAt=excluded.updatedAt').run(key,next.locale,next.revision,next.updatedAt);database.exec('COMMIT');return {...next,reused:false};
      }catch(e){database.exec('ROLLBACK');throw e;}
    },
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec(`
        CREATE TABLE IF NOT EXISTS app_users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          passwordHash TEXT NOT NULL,
          role TEXT NOT NULL,
          status TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          lastLoginAt TEXT,
          userJson TEXT NOT NULL
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_app_users_username ON app_users(username)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS app_invites (
          id TEXT PRIMARY KEY,
          codeHash TEXT NOT NULL UNIQUE,
          codePreview TEXT NOT NULL,
          status TEXT NOT NULL,
          createdBy TEXT,
          createdAt TEXT NOT NULL,
          usedBy TEXT,
          usedAt TEXT,
          note TEXT,
          inviteJson TEXT NOT NULL
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_app_invites_status ON app_invites(status)");
      teams.init();
      developer.init();
      lifecycle.init();
      db.exec("CREATE TABLE IF NOT EXISTS hmm_ui_preferences(username TEXT PRIMARY KEY,locale TEXT NOT NULL,revision INTEGER NOT NULL,updatedAt TEXT NOT NULL)");
    },
    sessionIdentity(username) {
      const row = requireDb().prepare(
        "SELECT id, username, role, status, passwordHash, updatedAt FROM app_users WHERE username = ? LIMIT 1"
      ).get(normalizeUsername(username));
      if (!row || row.status !== "active") return null;
      return {
        username: row.username,
        role: row.role === "admin" ? "admin" : "user",
        source: "user",
        credentialVersion: crypto.createHash("sha256")
          .update(JSON.stringify(["hmm-user-session-v1", row.id, row.passwordHash, row.role, row.status, row.updatedAt]))
          .digest("hex")
      };
    },
    async createInvite({ createdBy = "admin", note = "" } = {}) {
      const code = createInviteCode();
      const now = new Date().toISOString();
      const invite = {
        id: createId("invite"),
        codeHash: hashInviteCode(code),
        codePreview: previewInviteCode(code),
        status: "open",
        createdBy,
        createdAt: now,
        usedBy: null,
        usedAt: null,
        note: String(note || "").slice(0, 120)
      };
      requireDb().prepare(`
        INSERT INTO app_invites (
          id, codeHash, codePreview, status, createdBy, createdAt, usedBy, usedAt, note, inviteJson
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(invite.id, invite.codeHash, invite.codePreview, invite.status, invite.createdBy, invite.createdAt, invite.usedBy, invite.usedAt, invite.note, JSON.stringify(invite));
      return sanitizeInvite({ ...invite, code });
    },
    async consumeInvite(code, username) {
      const now = new Date().toISOString();
      const codeHash = hashInviteCode(code);
      const row = requireDb().prepare("SELECT * FROM app_invites WHERE codeHash = ? AND status = 'open' LIMIT 1").get(codeHash);
      if (!row) return null;
      const invite = inviteFromRow(row);
      const next = {
        ...invite,
        status: "used",
        usedBy: username,
        usedAt: now
      };
      requireDb().prepare(`
        UPDATE app_invites
        SET status = ?, usedBy = ?, usedAt = ?, inviteJson = ?
        WHERE id = ? AND status = 'open'
      `).run(next.status, next.usedBy, next.usedAt, JSON.stringify(next), next.id);
      return sanitizeInvite(next);
    },
    async registerWithInvite({ username, password, inviteCode }) {
      const normalizedUsername = normalizeUsername(username);
      validateUsername(normalizedUsername);
      validatePassword(password);
      if (reserved.has(normalizedUsername)) throw statusError(409, "用户名不可用");
      const database = requireDb();
      const existing = database.prepare("SELECT id FROM app_users WHERE username = ?").get(normalizedUsername);
      if (existing) throw statusError(409, "用户名已存在");
      const invite = database.prepare("SELECT * FROM app_invites WHERE codeHash = ? AND status = 'open' LIMIT 1").get(hashInviteCode(inviteCode));
      if (!invite) throw statusError(400, "邀请码无效或已使用");
      const now = new Date().toISOString();
      const user = {
        id: createId("user"),
        username: normalizedUsername,
        role: "user",
        status: "active",
        createdAt: now,
        updatedAt: now,
        lastLoginAt: null
      };
      const passwordHash = await hashPassword(password);
      const usedInvite = {
        ...inviteFromRow(invite),
        status: "used",
        usedBy: normalizedUsername,
        usedAt: now
      };
      try {
        database.exec("BEGIN");
        database.prepare(`
          INSERT INTO app_users (
            id, username, passwordHash, role, status, createdAt, updatedAt, lastLoginAt, userJson
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(user.id, user.username, passwordHash, user.role, user.status, user.createdAt, user.updatedAt, user.lastLoginAt, JSON.stringify(user));
        const inviteUpdate = database.prepare(`
          UPDATE app_invites
          SET status = ?, usedBy = ?, usedAt = ?, inviteJson = ?
          WHERE id = ? AND status = 'open'
        `).run(usedInvite.status, usedInvite.usedBy, usedInvite.usedAt, JSON.stringify(usedInvite), usedInvite.id);
        if (inviteUpdate.changes !== 1) {
          throw statusError(400, "邀请码无效或已使用");
        }
        database.exec("COMMIT");
      } catch (error) {
        try {
          database.exec("ROLLBACK");
        } catch {}
        throw error;
      }
      return sanitizeUser(user);
    },
    async verifyLogin(username, password) {
      const normalizedUsername = normalizeUsername(username);
      const row = requireDb().prepare("SELECT * FROM app_users WHERE username = ? AND status = 'active' LIMIT 1").get(normalizedUsername);
      if (!row) return null;
      const ok = await verifyPassword(password, row.passwordHash);
      if (!ok) return null;
      const user = userFromRow(row);
      user.lastLoginAt = new Date().toISOString();
      user.updatedAt = user.updatedAt || user.lastLoginAt;
      requireDb().prepare("UPDATE app_users SET lastLoginAt = ?, userJson = ? WHERE id = ?")
        .run(user.lastLoginAt, JSON.stringify(user), user.id);
      return sanitizeUser(user);
    },
    generationComplianceReviewer(username,siteAdminUsername){
      const account=username===siteAdminUsername?{username,role:'admin',status:'active',updatedAt:'reserved-site-account'}:requireDb().prepare('SELECT username,role,status,updatedAt FROM app_users WHERE username=?').get(username);
      return account?.status==='active'?{username:account.username,role:account.role,revision:crypto.createHash('sha256').update(JSON.stringify(account)).digest('hex')}:null;
    },
    generationComplianceAuthority({requester,actor,owner,siteAdminUsername}){
      const account=name=>name===siteAdminUsername?{username:name,role:'admin',status:'active',updatedAt:'reserved-site-account'}:requireDb().prepare('SELECT username,role,status,updatedAt FROM app_users WHERE username=?').get(name);
      const caller=account(requester.username);
      if(!caller||caller.status!=='active'||caller.role!==requester.role)throw statusError(403,'当前账号权限已变化');
      if(actor!==requester.username&&caller.role!=='admin')throw statusError(404,'检查不存在或无权访问');
      const source=account(actor);let allowed=source?.status==='active',team=null;
      if(owner.startsWith('team:'))try{const current=teams.requireAccess({username:actor,role:source?.role||'user'},owner.slice(5),'write');team={id:current.id,revision:current.revision,status:current.status,role:current.role};}catch(error){if(![403,404].includes(error.statusCode))throw error;allowed=false;}
      else allowed=allowed&&owner===actor;
      return {allowed:Boolean(allowed),revision:crypto.createHash('sha256').update(JSON.stringify({source:source||null,owner,team,allowed:Boolean(allowed)})).digest('hex')};
    },
    skillPublicationAuthority({requester,sourceActor,ownerKey,siteAdminUsername}) {
      const account=name=>name===siteAdminUsername?{username:name,role:'admin',status:'active',updatedAt:'reserved-site-account'}:requireDb().prepare('SELECT username,role,status,updatedAt FROM app_users WHERE username=?').get(name);
      const caller=account(requester.owner);
      if(!caller||caller.status!=='active'||caller.role!==requester.role)throw statusError(403,'当前账号已无核对权限');
      if(sourceActor!==requester.owner&&caller.role!=='admin')throw statusError(404,'技能来源不存在或无权访问');
      const source=account(sourceActor);let allowed=source?.status==='active',team=null;
      if(ownerKey.startsWith('team:')){
        try{const current=teams.requireAccess({username:sourceActor,role:source?.role||'user'},ownerKey.slice(5),'manage');team={id:current.id,revision:current.revision,role:current.role,status:current.status};}
        catch(error){if(![403,404].includes(error.statusCode))throw error;allowed=false;}
      }else allowed=allowed&&ownerKey===sourceActor;
      const revision=crypto.createHash('sha256').update(JSON.stringify({source:source||null,ownerKey,team,allowed:Boolean(allowed)})).digest('hex');
      return {sourceActor,ownerKey,allowed:Boolean(allowed),revision,requester:{username:caller.username,role:caller.role}};
    },
    async adminSnapshot() {
      return {
        users: requireDb().prepare("SELECT id,username,role,status,createdAt,updatedAt,lastLoginAt,userJson FROM app_users ORDER BY createdAt DESC").all().map(lifecycle.publicUser),
        invites: requireDb().prepare("SELECT * FROM app_invites ORDER BY createdAt DESC").all().map(lifecycle.publicInvite)
      };
    },
    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close user store: ${error.message}`);
      } finally {
        db = null;
      }
    }
  };
}

async function hashPassword(password) {
  validatePassword(password);
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scrypt(String(password), salt, 64);
  return `scrypt:${salt}:${Buffer.from(derived).toString("hex")}`;
}

async function verifyPassword(password, storedHash) {
  const parts = String(storedHash || "").split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hash] = parts;
  const derived = await scrypt(String(password || ""), salt, 64);
  const expected = Buffer.from(hash, "hex");
  return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
}

function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}

function validateUsername(username) {
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    throw statusError(400, "用户名需为 3-32 位字母、数字、点、下划线或短横线");
  }
}

function validatePassword(password) {
  if (String(password || "").length < 8) {
    throw statusError(400, "密码至少需要 8 位");
  }
}

function createInviteCode() {
  return `INV-${crypto.randomBytes(9).toString("base64url").toUpperCase()}`;
}

function previewInviteCode(code) {
  const value = String(code || "");
  return value.length <= 8 ? value : `${value.slice(0, 7)}...${value.slice(-4)}`;
}

function hashInviteCode(code) {
  return crypto.createHash("sha256").update(String(code || "").trim()).digest("hex");
}

function createId(prefix) {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
}

function userFromRow(row) {
  try {
    return JSON.parse(row.userJson);
  } catch {
    return {
      id: row.id,
      username: row.username,
      role: row.role,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      lastLoginAt: row.lastLoginAt
    };
  }
}

function inviteFromRow(row) {
  try {
    return JSON.parse(row.inviteJson);
  } catch {
    return {
      id: row.id,
      codeHash: row.codeHash,
      codePreview: row.codePreview,
      status: row.status,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      usedBy: row.usedBy,
      usedAt: row.usedAt,
      note: row.note
    };
  }
}

function createAccountLifecycleRepository({requireDb,reserved}){
  const statusError=(statusCode,message)=>Object.assign(new Error(message),{statusCode,expose:true,code:'ACCOUNT_LIFECYCLE_REJECTED'});
  const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const userFields='id,username,role,status,createdAt,updatedAt,lastLoginAt,userJson';
  const operation=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value);
  function admin(actor){const username=normalizeUsername(actor?.username);if(actor?.role!=='admin'||!username||username.length>160)throw statusError(403,'仅站点管理员可管理账号状态');return username;}
  function publicUser(row){return {id:row.id,username:row.username,role:row.role,status:row.status,createdAt:row.createdAt,updatedAt:row.updatedAt,lastLoginAt:row.lastLoginAt,lifecycleVersion:hash([row.id,row.username,row.role,row.status,row.updatedAt])};}
  function publicInvite(row){const value=inviteFromRow(row);return {id:row.id,codePreview:row.codePreview,status:row.status,createdBy:row.createdBy,createdAt:row.createdAt,usedBy:row.usedBy,usedAt:row.usedAt,note:row.note,revokedAt:value.revokedAt||null,lifecycleVersion:hash([row.id,row.status,row.createdAt,row.usedBy,row.usedAt,value.revokedAt||null])};}
  return {
    publicUser,publicInvite,
    init(){requireDb().exec(`CREATE TABLE IF NOT EXISTS hmm_account_lifecycle_commands(
      id INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT NOT NULL,operationId TEXT NOT NULL,requestSha256 TEXT NOT NULL,
      action TEXT NOT NULL,targetId TEXT NOT NULL,receiptJson TEXT NOT NULL,createdAt TEXT NOT NULL,UNIQUE(actor,operationId))`);},
    receipt(actor,id){const name=admin(actor);if(!operation(id))throw statusError(422,'操作编号无效');const row=requireDb().prepare('SELECT receiptJson FROM hmm_account_lifecycle_commands WHERE actor=? AND operationId=?').get(name,id);if(!row)throw statusError(404,'该操作尚无回执，请稍后核对');return {...JSON.parse(row.receiptJson),reused:true};},
    events(actor,{beforeId=Number.MAX_SAFE_INTEGER,limit=30}={}){admin(actor);if(!Number.isSafeInteger(beforeId)||beforeId<1||!Number.isSafeInteger(limit)||limit<1||limit>100)throw statusError(422,'记录分页无效');return requireDb().prepare('SELECT id,receiptJson FROM hmm_account_lifecycle_commands WHERE id<? ORDER BY id DESC LIMIT ?').all(beforeId,limit).map(row=>({id:row.id,...JSON.parse(row.receiptJson)}));},
    command(actor,body){
      const name=admin(actor),isUser=body?.action==='user.status',fields=isUser?['action','username','status','expectedVersion','reason','operationId']:['action','inviteId','expectedVersion','reason','operationId'];
      if(!body||typeof body!=='object'||Array.isArray(body)||!['user.status','invite.revoke'].includes(body.action)||Object.keys(body).some(key=>!fields.includes(key))||!operation(body.operationId)||typeof body.expectedVersion!=='string'||!/^[a-f0-9]{64}$/.test(body.expectedVersion)||typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>200||/[\u0000-\u001f\u007f]/.test(body.reason))throw statusError(422,'操作、版本、原因或编号无效');
      if(isUser&&typeof body.username!=='string')throw statusError(422,'账号名称无效');
      const targetId=isUser?normalizeUsername(body.username):body.inviteId;
      if(isUser){if(!/^[a-z0-9._-]{3,32}$/.test(targetId))throw statusError(422,'账号名称无效');if(!['active','disabled'].includes(body.status))throw statusError(422,'只支持停用或恢复普通账号');}
      else if(typeof targetId!=='string'||!/^invite-[a-f0-9-]{8,80}$/.test(targetId))throw statusError(422,'邀请码编号无效');
      const request={action:body.action,targetId,status:isUser?body.status:'revoked',expectedVersion:body.expectedVersion,reason:body.reason.trim()},requestSha256=hash(request),database=requireDb();
      database.exec('BEGIN IMMEDIATE');
      try{
        const prior=database.prepare('SELECT requestSha256,receiptJson FROM hmm_account_lifecycle_commands WHERE actor=? AND operationId=?').get(name,body.operationId);
        if(prior){if(prior.requestSha256!==requestSha256)throw statusError(409,'操作编号已用于不同参数');database.exec('COMMIT');return {...JSON.parse(prior.receiptJson),reused:true};}
        let before,after,changed=true;const createdAt=new Date().toISOString();
        if(isUser){
          if(targetId===name||reserved.has(targetId))throw statusError(409,'不能在此更改本人或站点管理员状态');
          const row=database.prepare('SELECT '+userFields+' FROM app_users WHERE username=?').get(targetId);
          if(!row)throw statusError(404,'账号不存在');if(row.role!=='user')throw statusError(409,'此操作只管理普通账号');
          before=publicUser(row);if(before.lifecycleVersion!==body.expectedVersion)throw statusError(409,'账号已变化，请刷新后核对');
          changed=row.status!==body.status;
          if(changed){const updatedAt=new Date(Math.max(Date.now(),(Date.parse(row.updatedAt)||0)+1)).toISOString(),next={...userFromRow(row),status:body.status,updatedAt};database.prepare('UPDATE app_users SET status=?,updatedAt=?,userJson=? WHERE id=?').run(next.status,updatedAt,JSON.stringify(next),row.id);}
          after=publicUser(database.prepare('SELECT '+userFields+' FROM app_users WHERE username=?').get(targetId));
        }else{
          const row=database.prepare('SELECT * FROM app_invites WHERE id=?').get(targetId);if(!row)throw statusError(404,'邀请码不存在');before=publicInvite(row);
          if(before.lifecycleVersion!==body.expectedVersion)throw statusError(409,'邀请码已变化，请刷新后核对');if(row.status!=='open')throw statusError(409,'只可撤销尚未使用的邀请码');
          const next={...inviteFromRow(row),status:'revoked',revokedAt:createdAt};delete next.code;delete next.codeHash;
          database.prepare("UPDATE app_invites SET status='revoked',inviteJson=? WHERE id=? AND status='open'").run(JSON.stringify(next),row.id);after=publicInvite(database.prepare('SELECT * FROM app_invites WHERE id=?').get(targetId));
        }
        const receipt={operationId:body.operationId,requestSha256,action:body.action,targetId,actor:name,reason:request.reason,changed,before,after,createdAt,reused:false};
        database.prepare('INSERT INTO hmm_account_lifecycle_commands(actor,operationId,requestSha256,action,targetId,receiptJson,createdAt) VALUES(?,?,?,?,?,?,?)').run(name,body.operationId,requestSha256,body.action,targetId,JSON.stringify(receipt),createdAt);
        database.exec('COMMIT');return receipt;
      }catch(error){database.exec('ROLLBACK');throw error;}
    }
  };
}

// Teams share the existing account database. Project capacity checks can run on
// the host's project/asset transaction, so checking a quota and inserting a
// project are one SQLite write transaction rather than a count-before-write race.
function createTeamRepository({ requireDb, reserved }) {
  const statusError=(statusCode,message)=>Object.assign(new Error(message),{statusCode,expose:true,code:'TEAM_WORKSPACE_REJECTED'});
  const actorName = actor => {
    const name=normalizeUsername(actor?.username);if(!name||name.length>80||/[\u0000-\u001f]/.test(name))throw statusError(403,'无法确认当前账号');return name;
  };
  const validId = value => typeof value==='string' && /^team-[a-f0-9-]{36}$/.test(value);
  const strict = (body, fields) => {
    if (!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).some(key=>!fields.includes(key))) throw statusError(422,'团队参数包含未支持的字段');
  };
  const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value==='object' ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
  const operationId = value => {
    if(typeof value!=='string'||!/^[A-Za-z0-9._:-]{1,160}$/.test(value))throw statusError(422,'请提供有效的团队操作编号');return value;
  };
  const capacity = (value, maximum) => {
    if(!Number.isSafeInteger(value)||value<1||value>maximum)throw statusError(422,'团队配额必须在允许的整数范围内');return value;
  };
  const get = (id, database=requireDb()) => {
    const team=validId(id)?database.prepare('SELECT * FROM hmm_teams WHERE id=?').get(id):null;
    if(!team)throw statusError(404,'团队不存在或无权访问');return team;
  };
  function requireAccess(actor,id,permission='read',database=requireDb(),allowArchived=false){
    const name=actorName(actor),team=get(id,database),member=database.prepare('SELECT * FROM hmm_team_members WHERE teamId=? AND username=? AND status=\'active\'').get(id,name);
    if(!availableUser(name,database)||!member || (team.status!=='active'&&!(allowArchived&&member.role==='owner')))throw statusError(404,'团队不存在或成员权限已撤销');
    if(permission==='write'&&!['owner','admin','editor'].includes(member.role))throw statusError(403,'当前团队角色仅可查看');
    if(permission==='manage'&&!['owner','admin'].includes(member.role))throw statusError(403,'当前团队角色不能管理成员或配额');
    if(permission==='owner'&&member.role!=='owner')throw statusError(403,'此操作仅限团队所有者');
    return {...team,role:member.role,ownerKey:'team:'+team.id};
  }
  function counts(id,database=requireDb()){
    const members=database.prepare("SELECT COUNT(*) AS n FROM hmm_team_members WHERE teamId=? AND status='active'").get(id).n;
    const table=database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mandrama_projects'").get();
    const projects=table?database.prepare("SELECT COUNT(*) AS n FROM mandrama_projects WHERE owner=? AND status<>'archived'").get('team:'+id).n:0;
    return {members,projects};
  }
  function detail(actor,id,database=requireDb()){
    const team=requireAccess(actor,id,'read',database,true),usage=counts(id,database);
    return {...team,currentUsername:actorName(actor),usage,generation:generationSnapshot(id,database),members:database.prepare("SELECT username,role,status,joinedAt,updatedAt FROM hmm_team_members WHERE teamId=? ORDER BY joinedAt,username").all(id)};
  }
  const defaultGenerationPolicy=Object.freeze({dailyImageLimit:100,dailyVideoLimit:20,maxConcurrent:4});
  function generationPolicy(body){
    const limits={dailyImageLimit:10000,dailyVideoLimit:1000,maxConcurrent:100};
    for(const [key,max]of Object.entries(limits))if(!Number.isSafeInteger(body[key])||body[key]<0||body[key]>max)throw statusError(422,'生成配额须为允许范围内的整数；0 表示暂停');
    return Object.fromEntries(Object.keys(limits).map(key=>[key,body[key]]));
  }
  function generationSnapshot(id,database,at=new Date()){
    const saved=database.prepare('SELECT dailyImageLimit,dailyVideoLimit,maxConcurrent FROM hmm_team_generation_limits WHERE teamId=?').get(id);
    const policy=saved||{...defaultGenerationPolicy},day=at.toISOString().slice(0,10),usage={imageUsed:0,videoUsed:0,active:0},records=[];
    const held=database.prepare('SELECT * FROM hmm_team_generation_reservations WHERE teamId=?').all(id),key=(kind,projectId,attemptId)=>JSON.stringify([kind,projectId,attemptId]);
    const pending=new Map(held.map(r=>[key(r.kind,r.projectId,r.attemptId),r]));
    function observe(kind,projectId,attempt,reservation){
      let state=String(attempt?.status||'unknown');
      const createdAt=reservation?.createdAt||attempt?.createdAt,validTime=typeof createdAt==='string'&&Number.isFinite(Date.parse(createdAt));
      const released=reservation?.state==='released'||attempt?.safeNoSubmission===true||['not_submitted','cancelled'].includes(state);
      const active=!released&&!['succeeded','failed','violation'].includes(state);
      if(!released&&(!validTime||new Date(createdAt).toISOString().slice(0,10)===day)){const field=kind==='image'?'imageUsed':kind==='video'?'videoUsed':'audioUsed';usage[field]=(usage[field]||0)+1;}
      if(active)usage.active++;
      records.push({kind,projectId,attemptId:reservation?.attemptId||attempt?.id,actor:reservation?.actor||attempt?.actor||attempt?.submittedBy||'',status:state,createdAt:validTime?createdAt:null,reserved:Boolean(reservation),released});
    }
    if(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mandrama_projects'").get()){
      for(const row of database.prepare('SELECT id,projectJson FROM mandrama_projects WHERE owner=?').all('team:'+id)){
        let project;try{project=JSON.parse(row.projectJson);}catch{throw statusError(503,'项目生成记录暂时无法核对，未开放新的生成');}
        for(const [kind,attempts]of [['image',project.imageGeneration?.attempts||[]],['video',project.videoAttempts||[]]]){
          if(!Array.isArray(attempts))throw statusError(503,'项目生成记录格式无法核对，未开放新的生成');
          const seen=new Set();
          for(const attempt of attempts){
            if(!attempt||typeof attempt.id!=='string'||seen.has(attempt.id))throw statusError(503,'项目生成操作身份无法核对');seen.add(attempt.id);
            const k=key(kind,row.id,attempt.id),reservation=pending.get(k);pending.delete(k);
            if(attempt.teamQuotaRequired===true&&!reservation&&attempt.quotaReservationPending===true)continue;
            observe(kind,row.id,attempt,reservation);
          }
        }
      }
    }
    // A reservation whose project record cannot be found remains occupied. It is never silently refunded.
    const featureRuns=new Map();
    if(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='feature_media_runs'").get()){
      for(const row of database.prepare('SELECT id,json FROM feature_media_runs WHERE projectOwner=?').all('team:'+id)){
        let value;try{value=JSON.parse(row.json);}catch{throw statusError(503,'动态媒体记录暂时无法核对');}featureRuns.set(row.id,value);
      }
    }
    for(const reservation of pending.values()){
      const record=featureRuns.get(reservation.attemptId.replace(/:\d+$/,''));
      const attempt=record&&record.projectId===reservation.projectId&&record.quotaKind===reservation.kind?{...record,id:reservation.attemptId}:null;
      observe(reservation.kind,reservation.projectId,attempt,reservation);
    }
    records.sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||'')||String(a.attemptId).localeCompare(String(b.attemptId)));
    return {day,timeZone:'UTC',policy,usage,records:records.slice(0,50)};
  }
  function event(database,id,actor,action,details,revision){
    database.prepare('INSERT INTO hmm_team_events(teamId,actor,action,revision,detailsJson,createdAt) VALUES(?,?,?,?,?,?)').run(id,actorName(actor),action,revision,JSON.stringify(details),new Date().toISOString());
  }
  function prior(database,actor,id,body,kind){
    const key=operationId(body.operationId),sha=hash(canonical({teamId:id,kind,body}));
    const receipt=database.prepare('SELECT * FROM hmm_team_receipts WHERE actor=? AND operationId=?').get(actorName(actor),key);
    if(receipt&&receipt.argumentsSha256!==sha)throw statusError(409,'此操作编号已用于不同参数，禁止重复执行');
    return {key,sha,receipt:receipt?JSON.parse(receipt.resultJson):null};
  }
  function finish(database,actor,id,prepared,result){
    database.prepare('INSERT INTO hmm_team_receipts(actor,operationId,teamId,argumentsSha256,resultJson,createdAt) VALUES(?,?,?,?,?,?)').run(actorName(actor),prepared.key,id,prepared.sha,JSON.stringify(result),new Date().toISOString());
    return result;
  }
  function availableUser(name,database){
    return reserved.has(name)||Boolean(database.prepare("SELECT 1 FROM app_users WHERE username=? AND status='active'").get(name));
  }
  return {
    init(){
      requireDb().exec(`CREATE TABLE IF NOT EXISTS hmm_teams (
        id TEXT PRIMARY KEY,name TEXT NOT NULL,owner TEXT NOT NULL,revision INTEGER NOT NULL,status TEXT NOT NULL,
        seatLimit INTEGER NOT NULL,projectLimit INTEGER NOT NULL,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS hmm_team_members (
          teamId TEXT NOT NULL,username TEXT NOT NULL,role TEXT NOT NULL,status TEXT NOT NULL,joinedAt TEXT NOT NULL,updatedAt TEXT NOT NULL,PRIMARY KEY(teamId,username));
        CREATE INDEX IF NOT EXISTS hmm_team_members_user ON hmm_team_members(username,status,teamId);
        CREATE TABLE IF NOT EXISTS hmm_team_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,teamId TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,revision INTEGER NOT NULL,detailsJson TEXT NOT NULL,createdAt TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS hmm_team_events_team ON hmm_team_events(teamId,id);
        CREATE TABLE IF NOT EXISTS hmm_team_receipts (
          actor TEXT NOT NULL,operationId TEXT NOT NULL,teamId TEXT NOT NULL,argumentsSha256 TEXT NOT NULL,resultJson TEXT NOT NULL,createdAt TEXT NOT NULL,PRIMARY KEY(actor,operationId));
        CREATE TABLE IF NOT EXISTS hmm_team_generation_limits (
          teamId TEXT PRIMARY KEY,dailyImageLimit INTEGER NOT NULL,dailyVideoLimit INTEGER NOT NULL,maxConcurrent INTEGER NOT NULL,updatedAt TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS hmm_team_generation_reservations (
          teamId TEXT NOT NULL,kind TEXT NOT NULL,projectId TEXT NOT NULL,attemptId TEXT NOT NULL,actor TEXT NOT NULL,requestSha256 TEXT NOT NULL,createdAt TEXT NOT NULL,claimToken TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(teamId,kind,attemptId));
        CREATE INDEX IF NOT EXISTS hmm_team_generation_reservations_project ON hmm_team_generation_reservations(teamId,projectId);`);
    },
    requireAccess,
    detail,
    reserveGeneration(actor,id,input){
      strict(input,['owner','projectId','kind','attemptId','requestSha256']);
      if(input.owner!=='team:'+id||!['image','video'].includes(input.kind)||typeof input.projectId!=='string'||typeof input.attemptId!=='string'||!/^[a-f0-9]{64}$/.test(input.requestSha256||''))throw statusError(422,'生成额度操作未绑定正确项目和参数');
      const database=requireDb();return database.transaction(()=>{
        const team=requireAccess(actor,id,'write',database),name=actorName(actor);
        const row=database.prepare('SELECT projectJson FROM mandrama_projects WHERE owner=? AND id=?').get(team.ownerKey,input.projectId);
        if(!row)throw statusError(404,'生成项目不存在或不属于当前团队');
        const project=JSON.parse(row.projectJson),attempt=(input.kind==='image'?project.imageGeneration?.attempts:project.videoAttempts)?.find(a=>a.id===input.attemptId);
        if(project.status==='archived'||!attempt||attempt.teamQuotaRequired!==true||attempt.quotaReservationPending!==true||(attempt.actor||attempt.submittedBy)!==name||attempt.requestSha256!==input.requestSha256||!['submitting','reserved'].includes(attempt.status))throw statusError(409,'生成额度只允许当前操作者的待提交原操作');
        const prior=database.prepare('SELECT * FROM hmm_team_generation_reservations WHERE teamId=? AND kind=? AND attemptId=?').get(id,input.kind,input.attemptId);
        if(prior&&(prior.state!=='released'||prior.projectId!==input.projectId||prior.actor!==name||prior.requestSha256!==input.requestSha256))throw statusError(409,'该生成操作已占用额度，请查询原操作，禁止再次提交');
        const snapshot=generationSnapshot(id,database),limit=snapshot.policy[input.kind==='image'?'dailyImageLimit':'dailyVideoLimit'],used=snapshot.usage[input.kind==='image'?'imageUsed':'videoUsed'];
        if(used>=limit)throw statusError(429,input.kind==='image'?'团队今日图片额度已满，未提交供应商':'团队今日视频额度已满，未提交供应商');
        if(snapshot.usage.active>=snapshot.policy.maxConcurrent)throw statusError(429,'团队同时生成数已达上限，请先查询原操作，未提交新的供应商请求');
        const createdAt=new Date().toISOString(),claimToken=crypto.randomUUID();
        database.prepare("INSERT INTO hmm_team_generation_reservations VALUES(?,?,?,?,?,?,?,?,'held') ON CONFLICT(teamId,kind,attemptId) DO UPDATE SET createdAt=excluded.createdAt,claimToken=excluded.claimToken,state='held'").run(id,input.kind,input.projectId,input.attemptId,name,input.requestSha256,createdAt,claimToken);
        event(database,id,actor,'generation.reserved',{kind:input.kind,projectId:input.projectId,attemptId:input.attemptId},team.revision);
        return {attemptId:input.attemptId,kind:input.kind,createdAt,teamRevision:team.revision,claimToken};
      }).immediate();
    },
    reserveFeatureGeneration(actor,id,input){
      strict(input,['projectId','runId','requestSha256']);
      const database=requireDb();return database.transaction(()=>{
        const team=requireAccess(actor,id,'write',database),name=actorName(actor);
        if(!database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='feature_media_runs'").get())throw statusError(409,'缺少原动态媒体预留');
        const row=database.prepare('SELECT json FROM feature_media_runs WHERE id=? AND projectOwner=? AND projectId=?').get(input.runId,team.ownerKey,input.projectId);
        const project=database.prepare('SELECT projectJson FROM mandrama_projects WHERE owner=? AND id=?').get(team.ownerKey,input.projectId);
        const run=row?JSON.parse(row.json):null;
        if(!project||JSON.parse(project.projectJson).status==='archived'||!run||run.actor!==name||run.inputHash!==input.requestSha256||run.status!=='reserved'||!['image','video','audio'].includes(run.quotaKind)||!Number.isInteger(run.quotaUnits)||run.quotaUnits<1||run.quotaUnits>16)throw statusError(409,'动态媒体配额必须绑定本人待提交的原项目操作');
        const snapshot=generationSnapshot(id,database),kind=run.quotaKind,count=run.quotaUnits;
        if(kind==='image'&&snapshot.usage.imageUsed+count>snapshot.policy.dailyImageLimit||kind==='video'&&snapshot.usage.videoUsed+count>snapshot.policy.dailyVideoLimit)throw statusError(429,'团队当日媒体额度不足，未提交');
        if(snapshot.usage.active+count>snapshot.policy.maxConcurrent)throw statusError(429,'团队同时生成数已达上限，未提交');
        const claims=[];for(let index=0;index<count;index++){
          const attemptId=run.id+':'+index;if(database.prepare('SELECT 1 FROM hmm_team_generation_reservations WHERE teamId=? AND kind=? AND attemptId=?').get(id,kind,attemptId))throw statusError(409,'原动态媒体操作已占用额度，禁止再次提交');
          const claimToken=crypto.randomUUID(),createdAt=new Date().toISOString();database.prepare("INSERT INTO hmm_team_generation_reservations VALUES(?,?,?,?,?,?,?,?,'held')").run(id,kind,input.projectId,attemptId,name,input.requestSha256,createdAt,claimToken);claims.push({kind,attemptId,claimToken});
        }
        event(database,id,actor,'generation.feature_reserved',{kind,projectId:input.projectId,runId:run.id,units:count},team.revision);return {claims};
      }).immediate();
    },
    releaseGeneration(actor,id,input){
      strict(input,['kind','attemptId','claimToken']);const name=actorName(actor),database=requireDb();
      return database.transaction(()=>{
        const row=database.prepare('SELECT * FROM hmm_team_generation_reservations WHERE teamId=? AND kind=? AND attemptId=?').get(id,input.kind,input.attemptId);
        if(!row||row.actor!==name||row.claimToken!==input.claimToken)throw statusError(409,'只能释放本次已确认未提交的生成名额');
        if(row.state==='released')return{released:true,reused:true};
        database.prepare("UPDATE hmm_team_generation_reservations SET state='released' WHERE teamId=? AND kind=? AND attemptId=?").run(id,input.kind,input.attemptId);
        event(database,id,actor,'generation.released',{kind:input.kind,projectId:row.projectId,attemptId:row.attemptId},get(id,database).revision);return{released:true};
      }).immediate();
    },
    list(actor,{includeArchived=false}={}){
      if(!availableUser(actorName(actor),requireDb()))return [];
      const rows=requireDb().prepare("SELECT t.id FROM hmm_teams t JOIN hmm_team_members m ON m.teamId=t.id WHERE m.username=? AND m.status='active' AND (t.status='active' OR (?=1 AND m.role='owner')) ORDER BY t.updatedAt DESC,t.id").all(actorName(actor),includeArchived?1:0);
      return rows.map(row=>{const value=detail(actor,row.id);delete value.members;return value;});
    },
    create(actor,body){
      strict(body,['name','seatLimit','projectLimit','operationId']);
      const name=String(body.name||'').trim();if(!name||name.length>80)throw statusError(422,'团队名称需为 1–80 个字符');
      const database=requireDb();return database.transaction(()=>{
        const prepared=prior(database,actor,'',body,'team.create');if(prepared.receipt)return {...detail(actor,prepared.receipt.teamId,database),reused:true};
        if(!availableUser(actorName(actor),database))throw statusError(403,'当前账号已停用，不能创建团队');
        const owner=actorName(actor);if(database.prepare("SELECT COUNT(*) AS n FROM hmm_teams WHERE owner=? AND status='active'").get(owner).n>=50)throw statusError(409,'每位所有者最多创建 50 个活跃团队');
        const id='team-'+crypto.randomUUID(),at=new Date().toISOString(),seatLimit=capacity(body.seatLimit??20,200),projectLimit=capacity(body.projectLimit??100,1000);
        database.prepare('INSERT INTO hmm_teams VALUES(?,?,?,1,\'active\',?,?,?,?)').run(id,name,owner,seatLimit,projectLimit,at,at);
        database.prepare('INSERT INTO hmm_team_members VALUES(?,?,\'owner\',\'active\',?,?)').run(id,owner,at,at);
        event(database,id,actor,'team.created',{name,seatLimit,projectLimit},1);finish(database,actor,id,prepared,{teamId:id});return detail(actor,id,database);
      }).immediate();
    },
    mutate(actor,id,body){
      const actions=['member.add','member.role','member.remove','member.leave','team.update','generation.policy','owner.transfer','team.archive','team.restore'];
      if(!body||!actions.includes(body.action))throw statusError(422,'不支持的团队操作');
      const fields=({'member.add':['username','role'],'member.role':['username','role'],'member.remove':['username'],'owner.transfer':['username'],'team.update':['name','seatLimit','projectLimit'],'generation.policy':['dailyImageLimit','dailyVideoLimit','maxConcurrent']})[body.action]||[];
      strict(body,['action','expectedRevision','operationId',...fields]);
      const database=requireDb();return database.transaction(()=>{
        const ownerAction=['owner.transfer','team.archive','team.restore'].includes(body.action);
        const team=requireAccess(actor,id,ownerAction?'owner':body.action==='member.leave'?'read':'manage',database,['team.archive','team.restore'].includes(body.action));
        const prepared=prior(database,actor,id,body,'team.mutate');if(prepared.receipt)return {...detail(actor,id,database),reused:true};
        if(team.status!=='active'&&body.action!=='team.restore')throw statusError(409,'归档团队请先恢复后修改');
        if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision!==team.revision)throw statusError(409,'团队已更新，请刷新后重试');
        const actorId=actorName(actor),at=new Date().toISOString(),usage=counts(id,database),next={name:team.name,status:team.status,seatLimit:team.seatLimit,projectLimit:team.projectLimit,owner:team.owner};
        let target=body.action==='member.leave'?actorId:normalizeUsername(body.username),details={};
        if(body.action.startsWith('member.')||body.action==='owner.transfer'){
          if(!reserved.has(target)&&!/^[a-z0-9._-]{3,32}$/.test(target))throw statusError(422,'成员账号格式无效');const member=database.prepare('SELECT * FROM hmm_team_members WHERE teamId=? AND username=?').get(id,target);
          if(body.action==='member.add'){
            if(!['admin','editor','viewer'].includes(body.role)||!availableUser(target,database))throw statusError(422,'成员必须是已启用账号，并使用有效角色');
            if(member?.status==='active')throw statusError(409,'该账号已在团队中');
            if(usage.members>=team.seatLimit)throw statusError(409,'团队席位已满');
            if(team.role==='admin'&&body.role==='admin')throw statusError(403,'管理员不能授予管理员角色');
            database.prepare("INSERT INTO hmm_team_members VALUES(?,?,?,'active',?,?) ON CONFLICT(teamId,username) DO UPDATE SET role=excluded.role,status='active',updatedAt=excluded.updatedAt").run(id,target,body.role,at,at);
          }else{
            if(!member||member.status!=='active')throw statusError(404,'团队成员不存在');
            if(body.action==='owner.transfer'){
              if(target===actorId||!availableUser(target,database))throw statusError(422,'请选择其他已启用成员');
              database.prepare("UPDATE hmm_team_members SET role=CASE WHEN username=? THEN 'owner' ELSE 'admin' END,updatedAt=? WHERE teamId=? AND username IN (?,?)").run(target,at,id,actorId,target);next.owner=target;
            }else{
              if(member.role==='owner')throw statusError(409,'请先转移团队所有权');
              if(team.role==='admin'&&member.role==='admin'&&target!==actorId)throw statusError(403,'管理员不能修改其他管理员');
              if(body.action==='member.role'){
                if(!['admin','editor','viewer'].includes(body.role)||(team.role==='admin'&&body.role==='admin'))throw statusError(403,'不能授予此角色');
                database.prepare('UPDATE hmm_team_members SET role=?,updatedAt=? WHERE teamId=? AND username=?').run(body.role,at,id,target);
              }else database.prepare("UPDATE hmm_team_members SET status='removed',updatedAt=? WHERE teamId=? AND username=?").run(at,id,target);
            }
          }
          details={username:target,...(body.role?{role:body.role}:{})};
        }else if(body.action==='team.update'){
          if(body.name!==undefined){next.name=String(body.name).trim();if(!next.name||next.name.length>80)throw statusError(422,'团队名称需为 1–80 个字符');}
          if(body.seatLimit!==undefined)next.seatLimit=capacity(body.seatLimit,200);
          if(body.projectLimit!==undefined)next.projectLimit=capacity(body.projectLimit,1000);
          if(next.seatLimit<usage.members||next.projectLimit<usage.projects)throw statusError(409,'配额不能低于当前已用量');
          details={name:next.name,seatLimit:next.seatLimit,projectLimit:next.projectLimit};
        }else if(body.action==='generation.policy'){
          details=generationPolicy(body);
          database.prepare('INSERT INTO hmm_team_generation_limits VALUES(?,?,?,?,?) ON CONFLICT(teamId) DO UPDATE SET dailyImageLimit=excluded.dailyImageLimit,dailyVideoLimit=excluded.dailyVideoLimit,maxConcurrent=excluded.maxConcurrent,updatedAt=excluded.updatedAt').run(id,details.dailyImageLimit,details.dailyVideoLimit,details.maxConcurrent,at);
        }else{next.status=body.action==='team.archive'?'archived':'active';details={status:next.status};}
        const revision=team.revision+1;
        database.prepare('UPDATE hmm_teams SET name=?,owner=?,status=?,seatLimit=?,projectLimit=?,revision=?,updatedAt=? WHERE id=?').run(next.name,next.owner,next.status,next.seatLimit,next.projectLimit,revision,at,id);
        event(database,id,actor,body.action,details,revision);finish(database,actor,id,prepared,{teamId:id,revision});
        if(body.action==='member.leave'||(body.action==='member.remove'&&target===actorId))return {id,revision,left:true};
        return {...detail(actor,id,database),...(body.action==='team.archive'?{status:'archived'}:{})};
      }).immediate();
    },
    events(actor,id,{beforeId=Number.MAX_SAFE_INTEGER,limit=50}={}){
      requireAccess(actor,id,'read',requireDb(),true);
      if(!Number.isSafeInteger(beforeId)||!Number.isSafeInteger(limit)||limit<1||limit>100)throw statusError(422,'变更记录分页无效');
      return requireDb().prepare('SELECT id,teamId,actor,action,revision,detailsJson,createdAt FROM hmm_team_events WHERE teamId=? AND id<? ORDER BY id DESC LIMIT ?').all(id,beforeId,limit).map(({detailsJson,...row})=>({...row,details:JSON.parse(detailsJson)}));
    },
    prepareProject(actor,id,body,database){
      const team=requireAccess(actor,id,'write',database),prepared=prior(database,actor,id,body,'project.create');
      if(prepared.receipt)return {team,prepared,projectId:prepared.receipt.projectId,reused:true};
      if(body.expectedTeamRevision!==team.revision)throw statusError(409,'团队权限或配额已更新，请刷新团队后创建');
      if(counts(id,database).projects>=team.projectLimit)throw statusError(409,'团队项目配额已用完');
      return {team,prepared};
    },
    finishProject(actor,id,prepared,projectId,database){
      event(database,id,actor,'project.created',{projectId},get(id,database).revision);return finish(database,actor,id,prepared,{projectId});
    }
  };
}

// Project-scoped access credentials are unrelated to supplier or administrator keys.
function createDeveloperAccessRepository({requireDb}) {
  const fail=(code,message)=>{throw statusError(code,message);},hash=value=>crypto.createHash('sha256').update(value).digest('hex');
  const strict=(body,keys)=>{if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!keys.includes(k)))fail(422,'开放通道参数包含未支持字段');};
  const digest=value=>hash(JSON.stringify(sort(value)));
  function sort(v){return Array.isArray(v)?v.map(sort):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])])):v;}
  const metadata=row=>({id:row.id,name:row.name,prefix:row.prefix,projectIds:JSON.parse(row.projectIdsJson),scopes:JSON.parse(row.scopesJson),revision:row.revision,status:row.status,createdAt:row.createdAt,expiresAt:row.expiresAt,lastUsedAt:row.lastUsedAt,revokedAt:row.revokedAt});
  const atomic=fn=>{const d=requireDb();d.exec('BEGIN IMMEDIATE');try{const result=fn(d);d.exec('COMMIT');return result;}catch(e){d.exec('ROLLBACK');throw e;}};
  const event=(d,id,action,details)=>d.prepare('INSERT INTO hmm_developer_events(keyId,action,detailsJson,createdAt) VALUES(?,?,?,?)').run(id,action,JSON.stringify(details),new Date().toISOString());
  const owned=(actor,id)=>{const row=requireDb().prepare('SELECT * FROM hmm_developer_keys WHERE id=? AND owner=?').get(id,actor.username);if(!row)fail(404,'找不到此项目访问密钥');return row;};
  const operation=value=>{if(typeof value!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(value))fail(422,'请提供有效的原操作编号');};
  return {
    init(){requireDb().exec(`CREATE TABLE IF NOT EXISTS hmm_developer_keys(id TEXT PRIMARY KEY,owner TEXT NOT NULL,source TEXT NOT NULL,credentialVersion TEXT NOT NULL,name TEXT NOT NULL,prefix TEXT NOT NULL,tokenHash TEXT NOT NULL UNIQUE,projectIdsJson TEXT NOT NULL,scopesJson TEXT NOT NULL,revision INTEGER NOT NULL,status TEXT NOT NULL,createdAt TEXT NOT NULL,expiresAt TEXT NOT NULL,lastUsedAt TEXT,revokedAt TEXT,operationId TEXT NOT NULL,argumentsSha256 TEXT NOT NULL,UNIQUE(owner,operationId));
      CREATE INDEX IF NOT EXISTS hmm_developer_keys_owner ON hmm_developer_keys(owner,createdAt);
      CREATE TABLE IF NOT EXISTS hmm_developer_events(id INTEGER PRIMARY KEY AUTOINCREMENT,keyId TEXT NOT NULL,action TEXT NOT NULL,detailsJson TEXT NOT NULL,createdAt TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS hmm_developer_events_key ON hmm_developer_events(keyId,id);
      CREATE TABLE IF NOT EXISTS hmm_developer_calls(keyId TEXT NOT NULL,operationId TEXT NOT NULL,tool TEXT NOT NULL,projectId TEXT NOT NULL,argumentsSha256 TEXT NOT NULL,status TEXT NOT NULL,resultJson TEXT,statusCode INTEGER,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,PRIMARY KEY(keyId,operationId));`);},
    list(actor){return requireDb().prepare("SELECT * FROM hmm_developer_keys WHERE owner=? ORDER BY (status='active' AND expiresAt>?) DESC,createdAt DESC LIMIT 100").all(actor.username,new Date().toISOString()).map(metadata);},
    create(actor,identity,body){
      strict(body,['name','projectIds','scopes','expiresInDays','operationId']);operation(body.operationId);
      if(!identity?.credentialVersion||identity.username!==actor.username)fail(403,'无法确认当前账号凭据版本');
      if(typeof body.name!=='string'||!body.name.trim()||body.name.length>80||!Array.isArray(body.projectIds)||body.projectIds.length<1||body.projectIds.length>20||new Set(body.projectIds).size!==body.projectIds.length||body.projectIds.some(id=>typeof id!=='string'||!/^[A-Za-z0-9._:-]{1,180}$/.test(id)))fail(422,'请填写名称并选择 1–20 个项目');
      if(!Array.isArray(body.scopes)||!body.scopes.includes('project.read')||new Set(body.scopes).size!==body.scopes.length||body.scopes.some(s=>!['project.read','canvas.edit','timeline.edit'].includes(s))||!Number.isSafeInteger(body.expiresInDays)||body.expiresInDays<1||body.expiresInDays>90)fail(422,'请选择有效权限和 1–90 天有效期');
      return atomic(d=>{
        const sha=digest(body),prior=d.prepare('SELECT * FROM hmm_developer_keys WHERE owner=? AND operationId=?').get(actor.username,body.operationId);
        if(prior){if(prior.argumentsSha256!==sha)fail(409,'原操作编号已绑定其他密钥参数');return{key:metadata(prior),secret:null,reused:true};}
        if(d.prepare("SELECT COUNT(*) AS n FROM hmm_developer_keys WHERE owner=? AND status='active' AND expiresAt>?").get(actor.username,new Date().toISOString()).n>=20)fail(409,'最多保留 20 个未过期的项目访问密钥');
        const secret='hmm_live_'+crypto.randomBytes(32).toString('base64url'),id='devkey-'+crypto.randomUUID(),now=new Date(),at=now.toISOString(),expiry=new Date(now.getTime()+body.expiresInDays*86400000).toISOString();
        d.prepare("INSERT INTO hmm_developer_keys VALUES(?,?,?,?,?,?,?,?,?,1,'active',?,?,NULL,NULL,?,?)").run(id,actor.username,identity.source,identity.credentialVersion,body.name.trim(),secret.slice(0,17),hash(secret),JSON.stringify(body.projectIds),JSON.stringify(body.scopes),at,expiry,body.operationId,sha);
        event(d,id,'created',{projectIds:body.projectIds,scopes:body.scopes,expiresAt:expiry});return{key:metadata(owned(actor,id)),secret,reused:false};
      });
    },
    revoke(actor,id,body){strict(body,['expectedRevision','operationId']);operation(body.operationId);return atomic(d=>{const row=owned(actor,id);if(row.status==='revoked')return{key:metadata(row),reused:true};if(body.expectedRevision!==row.revision)fail(409,'密钥版本已变化，请刷新');const at=new Date().toISOString();d.prepare("UPDATE hmm_developer_keys SET status='revoked',revision=revision+1,revokedAt=? WHERE id=?").run(at,id);event(d,id,'revoked',{});return{key:metadata(owned(actor,id)),reused:false};});},
    authenticate(token,resolveIdentity){
      if(typeof token!=='string'||!/^hmm_live_[A-Za-z0-9_-]{43}$/.test(token))fail(401,'项目访问密钥无效或已失效');
      const row=requireDb().prepare('SELECT * FROM hmm_developer_keys WHERE tokenHash=?').get(hash(token));
      if(!row||row.status!=='active'||row.expiresAt<=new Date().toISOString())fail(401,'项目访问密钥无效或已失效');
      const identity=resolveIdentity({username:row.owner,source:row.source});if(!identity||identity.credentialVersion!==row.credentialVersion)fail(401,'账号凭据已变化，请重新创建项目访问密钥');
      return{key:metadata(row),user:{username:row.owner,source:row.source,role:'user'}};
    },
    authorize(auth,projectId,scope){if(!auth.key.projectIds.includes(projectId)||!auth.key.scopes.includes(scope))fail(403,'此访问密钥未获项目或操作授权');},
    start(auth,body){operation(body.operationId);return atomic(d=>{const live=d.prepare('SELECT status,revision,expiresAt FROM hmm_developer_keys WHERE id=?').get(auth.key.id);if(!live||live.status!=='active'||live.revision!==auth.key.revision||live.expiresAt<=new Date().toISOString())fail(401,'项目访问密钥已失效');const sha=digest(body),prior=d.prepare('SELECT * FROM hmm_developer_calls WHERE keyId=? AND operationId=?').get(auth.key.id,body.operationId);if(prior){if(prior.argumentsSha256!==sha)fail(409,'原操作编号已绑定不同请求');return{reused:true,status:prior.status,result:prior.resultJson?JSON.parse(prior.resultJson):null,statusCode:prior.statusCode};}
      const at=new Date().toISOString(),since=new Date(Date.now()-60000).toISOString();if(d.prepare('SELECT COUNT(*) AS n FROM hmm_developer_calls WHERE keyId=? AND createdAt>?').get(auth.key.id,since).n>=60)fail(429,'每个密钥每分钟最多 60 次新操作');
      d.prepare("INSERT INTO hmm_developer_calls VALUES(?,?,?,?,?,'pending',NULL,NULL,?,?)").run(auth.key.id,body.operationId,body.tool,body.input.projectId,sha,at,at);d.prepare('UPDATE hmm_developer_keys SET lastUsedAt=? WHERE id=?').run(at,auth.key.id);event(d,auth.key.id,'called',{operationId:body.operationId,tool:body.tool,projectId:body.input.projectId,argumentsSha256:sha});return{reused:false};});},
    finish(auth,operationId,result,statusCode){return atomic(d=>{const text=JSON.stringify(result);if(Buffer.byteLength(text)>2*1024*1024)fail(503,'操作回执过大，请读取当前项目状态');const status=statusCode>=500?'unknown':statusCode>=400?'rejected':'completed';d.prepare('UPDATE hmm_developer_calls SET status=?,resultJson=?,statusCode=?,updatedAt=? WHERE keyId=? AND operationId=?').run(status,text,statusCode,new Date().toISOString(),auth.key.id,operationId);event(d,auth.key.id,'result',{operationId,status,statusCode});return{status};});},
    receipt(auth,id){operation(id);const row=requireDb().prepare('SELECT operationId,tool,projectId,argumentsSha256,status,statusCode,createdAt,updatedAt FROM hmm_developer_calls WHERE keyId=? AND operationId=?').get(auth.key.id,id);if(!row)fail(404,'找不到此操作回执');return row;},
    events(actor,id){owned(actor,id);return requireDb().prepare('SELECT action,detailsJson,createdAt FROM hmm_developer_events WHERE keyId=? ORDER BY id DESC LIMIT 100').all(id).map(({detailsJson,...r})=>({...r,details:JSON.parse(detailsJson)}));}
  };
}

function sanitizeUser(user) {
  const { passwordHash, ...safe } = user || {};
  return safe;
}

function sanitizeInvite(invite) {
  const { codeHash, ...safe } = invite || {};
  return safe;
}

function statusError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export {
  createUserStore,
  hashPassword,
  verifyPassword
};
