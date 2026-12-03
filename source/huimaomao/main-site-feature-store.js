import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { featureError, featureHash } from './main-site-feature-schema.js';

export function createMainSiteFeatureStore({dbPath,now=()=>Date.now()}={}){
 let db;
 const get=(sql,...args)=>db.prepare(sql).get(...args);
 const decode=row=>row?JSON.parse(row.json):null;
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 return {
  async initialize(){if(db)return;if(dbPath!==':memory:')await mkdir(path.dirname(path.resolve(dbPath)),{recursive:true});db=new DatabaseSync(dbPath);db.exec(`PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS main_site_feature_capabilities(id TEXT PRIMARY KEY,json TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS main_site_feature_previews(id TEXT PRIMARY KEY,actor TEXT NOT NULL,expires INTEGER NOT NULL,hash TEXT NOT NULL,json TEXT NOT NULL,featureId TEXT);
   CREATE TABLE IF NOT EXISTS main_site_features(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,enabled INTEGER NOT NULL,json TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS main_site_feature_tasks(id TEXT PRIMARY KEY,owner TEXT NOT NULL,featureId TEXT NOT NULL,requestId TEXT NOT NULL,json TEXT NOT NULL,UNIQUE(owner,featureId,requestId));
   CREATE TABLE IF NOT EXISTS main_site_feature_audit(id INTEGER PRIMARY KEY,actor TEXT NOT NULL,event TEXT NOT NULL,subject TEXT NOT NULL,occurredAt INTEGER NOT NULL);`);},
  preview({name,connection,discovery},actor){
   if(typeof name!=='string'||!name.trim()||name.length>80)throw featureError('FEATURE_NAME','请输入功能名称');
   const capabilities=discovery.capabilities.map(c=>({...c,id:featureHash(c)}));
   const preview={id:randomUUID(),revision:1,name:name.trim(),connection,capabilities,pending:discovery.pending||[],warnings:discovery.warnings||[],sources:discovery.sources||[],expiresAt:now()+1800000};preview.sha256=featureHash(preview);
   tx(()=>{for(const c of capabilities)db.prepare('INSERT OR IGNORE INTO main_site_feature_capabilities VALUES (?,?)').run(c.id,JSON.stringify(c));db.prepare('INSERT INTO main_site_feature_previews(id,actor,expires,hash,json) VALUES(?,?,?,?,?)').run(preview.id,actor,preview.expiresAt,preview.sha256,JSON.stringify(preview));});return preview;
  },
  activate({previewId,sha256,confirm},actor,currentFingerprint){return tx(()=>{
   const row=get('SELECT * FROM main_site_feature_previews WHERE id=?',previewId);
   if(!row||row.actor!==actor||row.expires<now()||row.hash!==sha256||confirm!==true)throw featureError('FEATURE_PREVIEW_STALE','预览无效或已过期，请重新识别',409);
   const p=decode(row);if(p.connection.fingerprint!==currentFingerprint)throw featureError('FEATURE_CONNECTION_CHANGED','接入点已变化，请重新识别',409);
   if(!p.capabilities.length)throw featureError('FEATURE_NOT_READY','没有可执行的兼容模型，不能启用',409);
   if(row.featureId)return decode(get('SELECT json FROM main_site_features WHERE id=?',row.featureId));
   const feature={id:randomUUID(),revision:1,enabled:true,name:p.name,connection:p.connection,capabilityIds:p.capabilities.map(c=>c.id),sources:p.sources,createdAt:now(),updatedAt:now()};
   db.prepare('INSERT INTO main_site_features VALUES(?,?,1,?)').run(feature.id,1,JSON.stringify(feature));db.prepare('UPDATE main_site_feature_previews SET featureId=? WHERE id=?').run(feature.id,p.id);db.prepare('INSERT INTO main_site_feature_audit(actor,event,subject,occurredAt) VALUES(?,?,?,?)').run(actor,'feature_enabled',feature.id,now());return feature;
  });},
  getPreview(id,actor){if(typeof id!=='string')throw featureError('FEATURE_INPUT','请提供预览编号');const row=get('SELECT * FROM main_site_feature_previews WHERE id=?',id);if(!row||row.actor!==actor)throw featureError('FEATURE_NOT_FOUND','预览不存在',404);return decode(row);},
  get(id){const f=decode(get('SELECT json FROM main_site_features WHERE id=?',id));if(!f)throw featureError('FEATURE_NOT_FOUND','功能不存在',404);return {...f,capabilities:f.capabilityIds.map(id=>decode(get('SELECT json FROM main_site_feature_capabilities WHERE id=?',id)))};},
  list({enabledOnly=false}={}){return db.prepare('SELECT id FROM main_site_features'+(enabledOnly?' WHERE enabled=1':'')+' ORDER BY rowid DESC').all().map(row=>this.get(row.id));},
  disable(id,revision,actor){return tx(()=>{const f=this.get(id);if(f.revision!==revision)throw featureError('FEATURE_REVISION','功能已变化，请刷新',409);delete f.capabilities;f.enabled=false;f.revision++;f.updatedAt=now();db.prepare('UPDATE main_site_features SET revision=?,enabled=0,json=? WHERE id=?').run(f.revision,JSON.stringify(f),id);db.prepare('INSERT INTO main_site_feature_audit(actor,event,subject,occurredAt) VALUES(?,?,?,?)').run(actor,'feature_disabled',id,now());return f;});},
  beginTask({owner,featureId,requestId,capability,inputHash}){return tx(()=>{if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{8,100}$/.test(requestId))throw featureError('FEATURE_REQUEST_ID','请求编号无效');const old=decode(get('SELECT json FROM main_site_feature_tasks WHERE owner=? AND featureId=? AND requestId=?',owner,featureId,requestId));if(old){if(old.capability.id!==capability.id||old.inputHash!==inputHash)throw featureError('FEATURE_IDEMPOTENCY','请求编号已被不同输入或模型使用',409);return {task:old,fresh:false};}const task={id:randomUUID(),owner,featureId,requestId,inputHash,capability,status:'submitting',createdAt:now()};db.prepare('INSERT INTO main_site_feature_tasks VALUES(?,?,?,?,?)').run(task.id,owner,featureId,requestId,JSON.stringify(task));return {task,fresh:true};});},
  tasks(owner,featureId){return db.prepare('SELECT json FROM main_site_feature_tasks WHERE owner=? AND featureId=? ORDER BY rowid DESC LIMIT 20').all(owner,featureId).map(decode);},
  task(id,owner,featureId){const t=decode(get('SELECT json FROM main_site_feature_tasks WHERE id=? AND owner=? AND featureId=?',id,owner,featureId));if(!t)throw featureError('FEATURE_TASK_NOT_FOUND','任务不存在',404);return t;},
  finish(task,result){const current=this.task(task.id,task.owner,task.featureId);if(['succeeded','failed'].includes(current.status))return current;const updated={...current,...result,updatedAt:now()};db.prepare('UPDATE main_site_feature_tasks SET json=? WHERE id=? AND owner=?').run(JSON.stringify(updated),task.id,task.owner);return updated;},
  close(){db?.close();db=null;}
 };
}
