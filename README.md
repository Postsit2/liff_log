# Check-in — ลงเวลาเข้า–ออกงานผ่าน LINE

เว็บแอปสำหรับพนักงานลงเวลาเข้างานและออกงานผ่าน LINE (LIFF) เก็บข้อมูลใน Cloudflare D1
และแสดงประวัติย้อนหลังพร้อมชั่วโมงทำงานรายวัน/รายสัปดาห์

## ใช้งาน

```sh
bun install
bun run dev       # เปิด http://127.0.0.1:5173
bun run typecheck
bun run build
bun test
```

ในเครื่องเปิดได้เลยด้วย **โหมดทดลอง** (`local-preview`) ไม่ต้องมี LINE เลย

## เปิดใช้ LINE จริง (LIFF)

1. สร้าง LINE Login channel (ประเภท LIFF) ที่ <https://developers.line.biz/console/>
2. ตั้ง Endpoint URL เป็นโดเมนของแอป (HTTPS) และเปิด scope `profile`, `openid`
3. ตรวจสอบการตั้งค่า LIFF ใน LINE Developers Console → Providers → channel → แท็บ LIFF → LIFF app:
   - Status: Published (ไม่ใช่ Developing สำหรับผู้ใช้ทั่วไป)
   - Endpoint URL: URL ของเว็บที่ deploy แล้ว (เช่น `https://checkin-line-rpd8a9.freebuff.site`)
   - Scope: เลือก `profile` และ `openid` (ต้องมี `openid` ไม่เช่นนั้น `getIDToken()` จะเป็น null)
   - Bot link feature: ตามต้องการ (ไม่จำเป็นสำหรับการลงเวลา)
   - Size: Full (แนะนำ)
3. ตั้งค่า:

| ที่ไหน | ชื่อค่า | ค่า |
| --- | --- | --- |
| Worker | `LINE_LOGIN_CHANNEL_ID` | Channel ID ของ LINE Login (ใช้ตรวจ id token ที่ `https://api.line.me/oauth2/v2.1/verify`) ใส่หลายค่าคั่นด้วย `,` ได้ เช่น `2013463553,2013463555` |
| Worker | `MANAGER_LINE_IDS` | LINE user id ของหัวหน้าที่ดูเวลาทั้งทีมได้ คั่นด้วย `,` |
| Worker | `WORK_START_TIME` | เวลาเข้างานมาตรฐานเริ่มต้น เช่น `09:00` (แก้ในหน้าเว็บทีหลังได้) |
| ฝั่งเว็บ (ตอน build) | `VITE_LIFF_ID` | LIFF ID เช่น `2001234567-AbCdEfGh` |

ตัวอย่างในเครื่อง: สร้างไฟล์ `.dev.vars` (Worker) และ `.env` (Vite)

```
LINE_LOGIN_CHANNEL_ID=2001234567
VITE_LIFF_ID=2001234567-AbCdEfGh
```

บน Cloudflare ให้ตั้ง `LINE_LOGIN_CHANNEL_ID` เป็น secret/variable ของ Worker
และส่ง `VITE_LIFF_ID` ตอน build (`VITE_LIFF_ID=... bun run build`)

ผู้ใช้จะต้องเปิดหน้านี้จากแอป LINE (rich menu / ลิงก์ LIFF) ระบบจะขอ id token
แล้วส่งเป็น `Authorization: Bearer <idToken>` ทุกครั้งที่เรียก API

LIFF ID (`VITE_LIFF_ID`) ไม่ใช่ Channel ID: หน้าตาเป็น `<Channel ID>-<ตัวอักษร>` เช่น `2013463555-AbCdEfGh`
หาได้ที่ LINE Developers Console → channel → แท็บ LIFF → LIFF ID
ถ้าใช้ channel หลายตัว (Developing / Review / Published) ให้ใส่ Channel ID ทุกตัวใน `LINE_LOGIN_CHANNEL_ID`

## ตรวจสอบเมื่อล็อกอินไม่สำเร็จ

- เปิดหน้าผ่าน `https://liff.line.me/<LIFF ID>` ไม่ใช่ URL ของเว็บโดยตรง
- LINE Developers Console → Providers → channel → แท็บ LIFF → LIFF app:
  - Status เป็น Published
  - Endpoint URL เป็น HTTPS และตรงกับโดเมนที่ deploy แล้ว
  - Scope เลือก `profile` และ `openid`
- Worker secret `LINE_LOGIN_CHANNEL_ID` ต้องตรงกับ Channel ID ของ LIFF channel (คั่นด้วย `,` ได้)
- Build-time `VITE_LIFF_ID` ต้องตรงกับ LIFF ID (รูปแบบ `<Channel ID>-<อักษร>`)
- ถ้าเปิดจากภายนอก LINE แล้วยังไม่ redirect ให้กดปุ่ม "เข้าสู่ระบบด้วย LINE"
- ถ้าได้ 401 หลังล็อกอิน ให้ตรวจสอบ scope `openid` และ Channel ID อีกครั้ง

## API

| Method | Path | คำอธิบาย |
| --- | --- | --- |
| GET | `/api/session` | ผู้ใช้ปัจจุบัน + โหมด (`line` / `preview` / `setup`) |
| GET | `/api/attendance` | วันนี้ + ประวัติ 200 รายการล่าสุด (จัดกลุ่มเป็นรายวัน) |
| POST | `/api/attendance` | `{ "kind": "in" \| "out", "note"?: string }` |
| GET | `/api/team?date=YYYY-MM-DD&month=YYYY-MM` | รายงานทีม: เข้า/ออก/สถานะ/ชั่วโมงของวันที่เลือก และยอดรวมเดือน (หัวหน้าเท่านั้น) |
| POST | `/api/team/leave` | `{ "memberId": "...", "day": "YYYY-MM-DD", "leave": true \| false }` บันทึกหรือยกเลิกวันลา |
| PUT | `/api/team/settings` | `{ "workStart": "09:00" }` ตั้งเวลาเข้างานมาตรฐาน |

กฎ: ลงเข้างานซ้ำไม่ได้ถ้ายังไม่ออกงาน, ลงออกงานไม่ได้ถ้ายังไม่เข้างาน (ตอบ `409`)
ทุกเวลาคิดตามเขตเวลา `Asia/Bangkok` และข้อมูลแยกตาม LINE user id

## Deploy ขึ้นออนไลน์

ต้องมี 4 อย่าง: โค้ดที่ build แล้ว, ฐานข้อมูล D1 (binding `DB`), ค่า `LINE_LOGIN_CHANNEL_ID` และ `MANAGER_LINE_IDS`
ตารางในฐานข้อมูลสร้างเองตอนเรียก API ครั้งแรก (`ensureSchema`) ไม่ต้องรัน migration

ห้าม deploy แบบไม่มี `LINE_LOGIN_CHANNEL_ID` เพราะบนโดเมนจริงระบบจะไม่ยอมรับใครเลย (ไม่มีโหมดทดลองบนออนไลน์)

### วิธีที่ 1: Publish ผ่าน Sites (แนะนำ)

1. ใส่ LIFF ID ตอน build: `VITE_LIFF_ID=2001234567-AbCdEfGh bun run build`
2. เพิ่มฐานข้อมูล D1 ชื่อ `DB` ให้โปรเจกต์ (Sites → Storage)
3. เพิ่มค่า `LINE_LOGIN_CHANNEL_ID` และ `MANAGER_LINE_IDS` ใน Sites → Secrets
4. กด Publish แล้วรอจนสถานะเป็น published
5. ตั้ง Endpoint URL ของ LIFF เป็น URL ของเว็บ แล้วเปิดลิงก์จากในแอป LINE
6. ถ้าแก้ secret หรือ storage ต้อง deploy ใหม่หนึ่งครั้ง

### วิธีที่ 2: Cloudflare Workers ด้วย Wrangler

```sh
bun x wrangler login
bun x wrangler d1 create attendance-db        # คัดลอก database_id
# ใส่ database_id ที่ได้ลงใน wrangler.jsonc (ช่อง d1_databases)
bun x wrangler secret put LINE_LOGIN_CHANNEL_ID
bun x wrangler secret put MANAGER_LINE_IDS
VITE_LIFF_ID=2001234567-AbCdEfGh bun run build
bun x wrangler deploy --config dist/web_app/wrangler.json
```

หลังแก้ `wrangler.jsonc` ต้อง `bun run build` ใหม่ทุกครั้ง เพราะไฟล์ config ที่ deploy มาจาก `dist/web_app/wrangler.json`
เปลี่ยน `name` ใน `wrangler.jsonc` เป็นชื่อ Worker ที่ต้องการก่อน deploy

`wrangler.jsonc` เก็บแค่ค่า binding ส่วนความลับใส่ด้วย `wrangler secret`
หลัง deploy ให้เปิด `https://<ชื่อ-worker>.workers.dev/api/health` ต้องได้ `{"ok":true}`

## หน้าสำหรับหัวหน้า (`/manager`)

- ดูเวลาเข้า/ออกงานของพนักงานทุกคนในวันที่เลือก พร้อมชั่วโมงรวมของวันนั้นและของเดือน
- สถานะรายวัน: ตรงเวลา / มาสาย / ขาด / ลา / วันหยุด / ยังไม่ลงเวลา
- เวลาเข้างานมาตรฐานแก้ได้ในหน้าเว็บ (ช่อง "เวลาเข้างานมาตรฐาน" ค่าเริ่มต้น 09:00) เก็บในตาราง `settings` · ตั้งค่าเริ่มต้นตอน deploy ด้วย `WORK_START_TIME` ได้
- นับมาสายเมื่อเวลาเข้างานครั้งแรกของวันหลังเวลาเข้างานมาตรฐาน · ขาดเมื่อเป็นวันทำงานที่ผ่านมาแล้วและไม่มีเวลาเข้า · วันเสาร์–อาทิตย์ขึ้นเป็นวันหยุด · วันนี้ที่ยังไม่ลงเวลาเป็น "ยังไม่ลงเวลา"
- คลิกที่สถานะ ขาด หรือ ยังไม่ลงเวลา เพื่อบันทึกว่าลา (คลิกอีกครั้งเพื่อยกเลิก) เก็บในตาราง `leaves`
- การ์ดสรุป: พนักงานทั้งหมด, มาแล้ว, มาสาย, ขาด, ลา, ชั่วโมงวันนี้, ชั่วโมงรวมเดือน
- เลือกวันที่และเดือนได้ ยอดรวมทั้งเดือนแสดงที่การ์ดด้านบนและช่องขวาสุดของตาราง
- รอบที่ยังไม่ลงเวลาออกงานจะแสดงแบบเรียลไทม์
- สิทธิ์: ใส่ LINE user id ใน `MANAGER_LINE_IDS` (คั่นด้วย `,`) · โหมดทดลองในเครื่องเปิดได้ทันที
- โหมดทดลองมีพนักงานตัวอย่าง 4 คนและข้อมูลย้อนหลัง 10 วันให้ลองดู

## โครงสร้าง

| Path | หน้าที่ |
| --- | --- |
| `src/client/App.tsx` | หน้าลงเวลา: นาฬิกา, ปุ่มเข้างาน/ออกงาน, สรุปวันนี้, ประวัติ |
| `src/client/ManagerApp.tsx` | หน้าหัวหน้า: ตารางเวลาเข้า/ออก/ชั่วโมงรายวัน และยอดรวมเดือน |
| `src/client/lib/liff.ts` | โหลด LIFF SDK, login, ดึง profile + id token |
| `src/client/lib/api.ts` | เรียก API พร้อม Bearer token |
| `src/client/lib/format.ts` | จัดรูปแบบเวลา/วัน/เดือน ตามเขตเวลาไทย |
| `src/worker/auth.ts` | ตรวจ id token กับ LINE และโหมดทดลองในเครื่อง |
| `src/worker/app.ts` | เส้นทาง API + กฎการลงเวลา |
| `src/worker/db.ts` | ตาราง `attendance` / `employees` และการสรุปชั่วโมงรายวัน |
| `src/shared/types.ts` | โมเดลข้อมูลที่ใช้ร่วมกัน |
