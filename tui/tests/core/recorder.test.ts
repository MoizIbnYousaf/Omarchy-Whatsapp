import { describe, expect, test } from "../expect.ts";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";import {tmpdir} from "node:os";
import {Recorder} from "../../src/core/recorder.ts";
test("terminal recorder uses private file descriptors and requires explicit stop/finalize",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"omawa-recorder-")),path=join(dir,"synthetic-voice.ogg"),program=join(dir,"fake-recorder");const calls:string[]=[];
  writeFileSync(path,"",{mode:0o600});writeFileSync(program,'#!/usr/bin/python3\nimport os,sys,signal,time,json\nsignal.signal(signal.SIGINT,lambda *_:sys.exit(0))\nos.write(1,b"OggS"+json.dumps(sys.argv[1:]).encode())\ntime.sleep(30)\n',{mode:0o700});
  const r=new Recorder({call:async(cmd,p)=>{calls.push(String(p?.action));return {ok:true,path};}},program);
  try{expect(r.active).toBe(false);await r.start("synthetic");await new Promise(r=>setTimeout(r,60));expect(r.active).toBe(true);expect(calls).toEqual(["create"]);
    expect(await r.stop("synthetic")).toBe(path);expect(calls).toEqual(["create","finalize"]);expect(r.active).toBe(false);
    const bytes=readFileSync(path,"utf8");expect(bytes.startsWith("OggS")).toBe(true);expect(bytes).toContain("pipe:1");expect(bytes).not.toContain(path);
  }finally{await r.discard("synthetic");rmSync(dir,{recursive:true});}
});
