import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
export const targets=['mac-arm64','mac-x64','windows-x64'];
export const sha256=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
export function origin(value){const u=new URL(value);if(u.username||u.password||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))))throw Error('Studio origin must use HTTPS or loopback HTTP');return u.origin;}
