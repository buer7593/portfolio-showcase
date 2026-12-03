import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// Catalog fixtures forbid every outbound socket. The speech+signed-Agent fixture
// may read only its own Agent's loopback policy endpoint; providers remain denied.
let speechAgent=null;
if(process.env.MANDRAMA_LOCAL_SPEECH_FIXTURE==='1'&&process.env.NODE_ENV==='test'&&process.env.HOST==='127.0.0.1'&&path.dirname(path.resolve(process.env.DATA_DIR||'.'))===path.resolve(os.tmpdir())&&path.basename(process.env.DATA_DIR||'').startsWith('hmm-team-http-')&&process.env.AGENT_INTERNAL_URL){
  const url=new URL(process.env.AGENT_INTERNAL_URL);
  if(url.hostname==='127.0.0.1'&&url.protocol==='http:'&&url.port)speechAgent=url;
}
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const value=Array.isArray(args[0])?args[0]:args,first=value[0],options=first&&typeof first==='object'?first:{port:first,host:typeof value[1]==='string'?value[1]:undefined};
  if(speechAgent&&options.host==='127.0.0.1'&&String(options.port)===speechAgent.port)return connect.apply(this,args);
  throw Object.assign(new Error('VIDEO_CATALOG_FIXTURE_FORBIDS_OUTBOUND_CONNECTIONS'), {
    code: 'VIDEO_CATALOG_FIXTURE_NETWORK_FORBIDDEN'
  });
};
