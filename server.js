require("dotenv").config();
const express=require("express"), helmet=require("helmet"), rateLimit=require("express-rate-limit");
const Database=require("better-sqlite3"), multer=require("multer"), path=require("path"), fs=require("fs");
const app=express(), db=new Database("study-india.sqlite");
const PORT=process.env.PORT||3000;
if(!process.env.ADMIN_PASSWORD) console.warn("WARNING: Set ADMIN_PASSWORD in .env before deployment.");
fs.mkdirSync("uploads",{recursive:true});
db.exec(`
CREATE TABLE IF NOT EXISTS content(
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, subject TEXT DEFAULT 'General',
 type TEXT NOT NULL, description TEXT DEFAULT '', url TEXT DEFAULT '', filename TEXT DEFAULT '',
 telegram_message_id INTEGER UNIQUE, telegram_file_id TEXT, protected INTEGER DEFAULT 0,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS progress(
 id INTEGER PRIMARY KEY AUTOINCREMENT, student_key TEXT NOT NULL, content_id INTEGER NOT NULL,
 completed INTEGER DEFAULT 1, UNIQUE(student_key,content_id)
);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
`);
function ensureColumn(name,def){try{db.exec(`ALTER TABLE content ADD COLUMN ${name} ${def}`)}catch(e){}}
ensureColumn("telegram_file_id","TEXT"); ensureColumn("protected","INTEGER DEFAULT 0");
app.use(helmet({contentSecurityPolicy:false}));
app.use(express.json({limit:"1mb"})); app.use(express.static("public"));
app.use("/uploads",express.static("uploads"));
app.use("/api/",rateLimit({windowMs:60000,max:120}));
const upload=multer({dest:"uploads/",limits:{fileSize:100*1024*1024}});
function admin(req,res,next){
 const token=req.headers["x-admin-password"];
 if(!process.env.ADMIN_PASSWORD || token!==process.env.ADMIN_PASSWORD) return res.status(401).json({error:"Admin authentication required"});
 next();
}
app.get("/api/health",(req,res)=>res.json({ok:true,telegramConfigured:!!(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHANNEL_ID)}));
app.get("/api/content",(req,res)=>{
 const rows=db.prepare("SELECT id,title,subject,type,description,url,filename,telegram_file_id,protected,created_at FROM content ORDER BY created_at DESC").all();
 res.json(rows.map(x=>({...x,url:x.filename?"/uploads/"+x.filename:(x.telegram_file_id?"/api/telegram-file/"+x.id:x.url)})));
});
app.post("/api/admin/login",(req,res)=>{
 if(req.body.password && req.body.password===process.env.ADMIN_PASSWORD) return res.json({ok:true});
 res.status(401).json({error:"Incorrect password"});
});
app.post("/api/admin/content",admin,upload.single("file"),(req,res)=>{
 const {title,subject="General",type="video",description="",url=""}=req.body;
 if(!title) return res.status(400).json({error:"Title is required"});
 const filename=req.file?req.file.filename:"";
 const info=db.prepare("INSERT INTO content(title,subject,type,description,url,filename) VALUES(?,?,?,?,?,?)")
 .run(title,subject,type,description,url,filename);
 res.json({ok:true,id:info.lastInsertRowid});
});
app.delete("/api/admin/content/:id",admin,(req,res)=>{
 db.prepare("DELETE FROM content WHERE id=?").run(req.params.id); res.json({ok:true});
});
app.post("/api/progress",(req,res)=>{
 const {studentKey,contentId}=req.body;
 if(!studentKey||!contentId) return res.status(400).json({error:"Missing progress details"});
 db.prepare("INSERT INTO progress(student_key,content_id) VALUES(?,?) ON CONFLICT(student_key,content_id) DO UPDATE SET completed=1")
 .run(studentKey,contentId); res.json({ok:true});
});
app.get("/api/progress/:studentKey",(req,res)=>{
 res.json(db.prepare("SELECT content_id FROM progress WHERE student_key=? AND completed=1").all(req.params.studentKey).map(x=>x.content_id));
});
// Telegram file proxy: token remains on the server, never in browser HTML.
app.get("/api/telegram-file/:id",async(req,res)=>{
 const row=db.prepare("SELECT telegram_file_id,protected FROM content WHERE id=?").get(req.params.id);
 if(!row||!row.telegram_file_id) return res.status(404).send("File not available");
 if(row.protected) return res.status(403).send("This Telegram post is protected. Ask the channel admin to disable content protection and repost the file.");
 try{
  const token=process.env.TELEGRAM_BOT_TOKEN;
  const f=await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(row.telegram_file_id)}`).then(r=>r.json());
  if(!f.ok) throw new Error(f.description||"Telegram getFile failed");
  const upstream=await fetch(`https://api.telegram.org/file/bot${token}/${f.result.file_path}`);
  if(!upstream.ok) throw new Error("Telegram file download failed");
  res.setHeader("Content-Type",upstream.headers.get("content-type")||"application/octet-stream");
  res.setHeader("Content-Disposition","inline");
  const buf=Buffer.from(await upstream.arrayBuffer());res.send(buf);
 }catch(e){console.error(e);res.status(502).send("Unable to retrieve Telegram file");}
});
async function telegramPoll(){
 const token=process.env.TELEGRAM_BOT_TOKEN, channel=process.env.TELEGRAM_CHANNEL_ID;
 if(!token||!channel){console.log("Telegram sync not configured; add bot token and channel ID to .env");return;}
 let offset=Number(db.prepare("SELECT value FROM settings WHERE key='telegram_offset'").get()?.value||0);
 while(true){
  try{
   const r=await fetch(`https://api.telegram.org/bot${token}/getUpdates?timeout=25&offset=${offset}&allowed_updates=%5B%22channel_post%22%5D`);
   const data=await r.json();
   if(!data.ok) throw new Error(data.description||"Telegram API error");
   for(const u of data.result||[]){
    offset=u.update_id+1;
    db.prepare("INSERT INTO settings(key,value) VALUES('telegram_offset',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(offset));
    const p=u.channel_post;
    if(!p||String(p.chat.id)!==String(channel)) continue;
    const doc=p.document, video=p.video, media=video||doc;
    const title=(p.caption||p.text|| (video?"Telegram video":doc?.file_name||"Telegram document")).slice(0,180);
    const type=video?"video":(doc?(doc.mime_type==="application/pdf"||/\\.pdf$/i.test(doc.file_name||"")?"pdf":"file"):"notice");
    db.prepare(`INSERT OR IGNORE INTO content(title,subject,type,description,url,filename,telegram_message_id,telegram_file_id,protected)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(title,"Telegram Channel",type,p.caption||p.text||"","", "",p.message_id,media?.file_id||null,p.has_protected_content?1:0);
   }
  }catch(e){console.error("Telegram sync:",e.message);await new Promise(r=>setTimeout(r,5000));}
 }
}
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`Study India running at http://localhost:${PORT}`));
telegramPoll();
