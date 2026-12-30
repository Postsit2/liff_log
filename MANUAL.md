# Check-in — สรุปโปรเจกต์และคู่มือการติดตั้ง/ใช้งาน

> อัปเดต: 30 ธันวาคม 2026 · commit `2add100` (branch `main`)

## 1. สรุปโปรเจกต์

เว็บแอปลงเวลาเข้า–ออกงานสำหรับพนักงานร้าน ผ่าน LINE LIFF (LINE Front-end Framework)
หน้าบ้านเป็น React + Vite + Tailwind ส่วนหลังบ้านเป็น Cloudflare Worker (Hono)
เก็บข้อมูลใน Cloudflare D1 และ deploy ผ่าน Sites

### ระบบจริง (Production)

| รายการ | ค่า |
| --- | --- |
| URL หลัก | https://checkin-line-rpd8a9.freebuff.site |
| URL preview | https://checkin-line-rpd8a9-preview.freebuff.site |
| ลิงก์ LIFF (ส่งให้พนักงาน) | https://liff.line.me/2013465452-8Pr1w2Me |
| LIFF ID | `2013465452-8Pr1w2Me` |
| ฐานข้อมูล | Cloudflare D1 binding `DB` (preview + production) |
| Health check | https://checkin-line-rpd8a9.freebuff.site/api/health → `{"ok":true}` |
| Repo | git@github.com:Postsit2/liff_log.git (branch `main`) |

### ฟีเจอร์หลัก

- **ลงเวลาเข้า–ออก** ผ่าน LINE: กดปุ่มเขียว/แดง, ตรวจ GPS รัศมีออฟฟิศฝั่ง server, เสียงและ overlay ยืนยันสำเร็จ, รองรับ `?auto=1` ลงเวลาอัตโนมัติ
- **สแกน QR ก่อนเข้างาน** (แทน selfie): ผู้จัดการ/owner กด "แสดง QR ลงเวลา" ในหน้า `/manager` รหัสเปลี่ยนทุก 60 วินาที พนักงานสแกนในหน้าเว็บก่อนลงเวลาเข้างาน ตั้งค่าได้ 3 โหมด: ปิด / เปิด (สแกนทุกครั้ง) / อัตโนมัติ (ก่อน 06:00 น. ไม่ต้องสแกน แต่ต้องอยู่ในรัศมีออฟฟิศด้วย GPS) · ส่ง **ลิงก์ QR** (`/qr?key=...`) ให้เครื่องอื่นเปิดได้ · ตั้ง **ประกาศใต้ QR** (หลายรายการ และกำหนดว่าอันไหนต้องกดรับทราบ) ได้ · รหัส QR ใช้ได้ครั้งเดียว หลังมีคนสแกนสำเร็จจะหมุนรหัสใหม่ภายใน 2 วินาที
- **ข้อมูลรายวัน**: สถานะ ตรงเวลา / มาสาย / ขาด / ลา / วันหยุด / ยังไม่ลงเวลา, ชั่วโมงทำงานและ OT รายวัน/รายเดือน
- **กะ 6 แบบ**: `standard`, `back`, `cashier_am`, `cashier_pm`, `cleaner`, `manager`, `owner` — ตั้งเวลาเข้า เวลาออกบังคับ ค่ามาสาย และวันหยุดวันพระแยกตามกะได้
- **วันหยุด**: เสาร์–อาทิตย์, วันพระ (15 ค่ำ ตามปฏิทินจันทรคติไทย) และวันหยุดที่หัวหน้าเพิ่มเอง
- **คำขอลา**: พนักงานส่งคำขอ → หัวหน้าอนุมัติ/ไม่อนุมัติ, หัวหน้าลงวันลาเองได้
- **หน้าหัวหน้า `/manager`**: ตารางเวลาทีมรายวัน, ยอดรวมเดือน, จัดการพนักงาน, กะ, วันหยุด, คำขอลา, ตั้งค่าออฟฟิศ, export PDF
- **หน้าแอดมิน `/dashboard`**: จัดการพนักงาน/กะ/วันหยุด, audit log, บันทึกข้อผิดพลาด (error log), ส่งแจ้งเตือนรายวัน
- **แจ้งเตือนรายวัน**: Cron `30 3 * * *` (10:30 น. เวลาไทย) ส่งสรุปผ่าน LINE

### โครงสร้างไฟล์สำคัญ

| Path | หน้าที่ |
| --- | --- |
| `src/client/App.tsx` | หน้าลงเวลาของพนักงาน |
| `src/client/ManagerApp.tsx` | หน้าหัวหน้า (`/manager`) |
| `src/client/DashboardApp.tsx` | หน้าแอดมิน (`/dashboard`) |
| `src/client/lib/` | LIFF, API client, จัดรูปแบบเวลา, สร้าง PDF |
| `src/worker/index.ts` | entry Worker + cron แจ้งเตือนรายวัน |
| `src/worker/app.ts` | เส้นทาง API และกฎการลงเวลา |
| `src/worker/auth.ts` | ตรวจ LINE id token / โหมดทดลอง |
| `src/worker/db.ts` | สร้างตารางอัตโนมัติและ helper ฐานข้อมูล |
| `src/worker/thaiLunar.ts` | คำนวณวันพระ (15 ค่ำ) |
| `src/shared/types.ts` | type ที่ใช้ร่วมกัน client/server |
| `wrangler.jsonc`, `deploy.json`, `site.json` | config การ deploy |

### ตารางใน D1

`attendance`, `employees`, `leaves`, `leave_requests`, `settings`, `holidays`, `audit_log`, `error_log`
สร้างอัตโนมัติตอนเรียก API ครั้งแรก (`ensureSchema`) — ไม่ต้องรัน migration

## 2. คู่มือการติดตั้ง (สำหรับผู้ดูแล)

### 2.1 เตรียมเครื่องมือ

- Bun (https://bun.sh) และ Git
- บัญชี LINE Developers (สำหรับสร้าง LIFF)
- บัญชี Sites/Cloudflare (สำหรับ deploy)

### 2.2 รันในเครื่อง (โหมดทดลอง ไม่ต้องมี LINE)

```sh
bun install
bun run dev        # เปิด http://127.0.0.1:5173
```

- เปิด `http://127.0.0.1:5173/` = หน้าพนักงาน (โหมดทดลอง `local-preview`)
- เปิด `http://127.0.0.1:5173/manager` = หน้าหัวหน้า (มีพนักงานตัวอย่าง 4 คน)
- ตรวจสอบก่อน deploy: `bun run typecheck`, `bun test`, `bun run build`

### 2.3 ตั้งค่า LINE LIFF

1. เข้า https://developers.line.biz/console/ → สร้าง Provider → สร้าง channel ประเภท **LINE Login** → เพิ่ม LIFF app
2. ตั้งค่า LIFF app:
   - **Endpoint URL**: `https://checkin-line-rpd8a9.freebuff.site`
   - **Scope**: เลือก `profile` และ `openid` (ต้องมี `openid` ไม่งั้น id token เป็น null)
   - **Status**: Published
   - **Size**: Full
3. คัดลอก **LIFF ID** (รูปแบบ `<Channel ID>-<ตัวอักษร>`)

### 2.4 ตัวแปรและความลับที่ต้องตั้ง

| ที่ตั้ง | ชื่อ | ตัวอย่าง/คำอธิบาย |
| --- | --- | --- |
| ฝั่งเว็บตอน build (`.env`) | `VITE_LIFF_ID` | `2013465452-8Pr1w2Me` |
| Worker secret/variable | `LINE_LOGIN_CHANNEL_ID` | Channel ID ของ LINE Login (ใส่หลายค่าคั่น `,` ได้) |
| Worker secret/variable | `MANAGER_LINE_IDS` | LINE user id ของหัวหน้า คั่นด้วย `,` |
| Worker secret | `LINE_CHANNEL_ACCESS_TOKEN` | Channel access token สำหรับส่งข้อความแจ้งเตือน |
| Worker variable | `WORK_START_TIME` | เวลาเข้างานมาตรฐาน เช่น `09:00` (แก้ในหน้าเว็บทีหลังได้) |

ไฟล์ `.env` และ `.dev.vars` อยู่ใน `.gitignore` — ห้าม commit ความลับ

### 2.5 Deploy ขึ้น Production (ผ่าน Sites)

```sh
bun run build
bun run typecheck
bun test
```

จากนั้น deploy โปรเจกต์ด้วย Sites (siteId `10e6757c-9375-4b47-8859-144e7c5d45ee`, `deploy.json`)
หรือใช้ Freebuff: สั่ง deploy ไปที่ environment `production`

ตรวจหลัง deploy:

```sh
bun run smoke:prod
```

หรือเช็กด้วยมือ:

```sh
curl https://checkin-line-rpd8a9.freebuff.site/api/health
# ต้องได้ {"ok":true,"version":"..."}
```

### 2.6 ย้อนเวอร์ชัน (Rollback)

Sites ยังไม่มีคำสั่ง rollback อัตโนมัติ ให้ใช้สคริปต์นี้:

```sh
bun run rollback
```

สคริปต์จะ:
1. ตรวจว่า working tree สะอาด
2. ใช้ `git revert --no-edit HEAD` เพื่อย้อน commit ล่าสุด (ไม่ลบประวัติ)
3. รัน `bun run typecheck` และ `bun run build`

จากนั้นทำต่อด้วยมือ:

```sh
git push origin main
bun run smoke:prod   # หลัง deploy
```

ขั้นตอน deploy: เปิด Sites panel → เลือก environment `production` → deploy ด้วย `deploy.json`

ถ้าต้องการย้อน commit อื่น: `bun run rollback -- <commit>`

### 2.7 Deploy ทางเลือก: Cloudflare Workers ด้วย Wrangler

```sh
bun x wrangler login
bun x wrangler d1 create attendance-db      # คัดลอก database_id ใส่ wrangler.jsonc
bun x wrangler secret put LINE_LOGIN_CHANNEL_ID
bun x wrangler secret put MANAGER_LINE_IDS
bun x wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
VITE_LIFF_ID=2013465452-8Pr1w2Me bun run build
bun x wrangler deploy --config dist/web_app/wrangler.json
```

### 2.7 ปัญหาที่พบบ่อย

| อาการ | ตรวจสอบ |
| --- | --- |
| ล็อกอินไม่ผ่าน / 401 | เปิดผ่าน `https://liff.line.me/<LIFF ID>`, scope ต้องมี `openid`, `LINE_LOGIN_CHANNEL_ID` ตรงกับ channel, `VITE_LIFF_ID` ตรงกับ LIFF ID |
| ปุ่มลงเวลาไม่ทำงาน | ตรวจ `/api/health`, ดูแผง error log ใน `/dashboard`, ตรวจ GPS ว่าอยู่ในรัศมีออฟฟิศ |
| ไม่เห็นหน้าหัวหน้า | เพิ่ม LINE user id ใน `MANAGER_LINE_IDS` แล้ว deploy ใหม่ |
| แก้ secret แล้วไม่มีผล | ต้อง deploy ใหม่หนึ่งครั้ง |

## 3. คู่มือการใช้งานเบื้องต้น

### 3.1 พนักงาน (เปิดจากลิงก์ LIFF ในแอป LINE)

1. เปิดลิงก์ `https://liff.line.me/2013465452-8Pr1w2Me` ในแอป LINE ครั้งแรกกด "เข้าสู่ระบบด้วย LINE"
2. หน้าแรกแสดงนาฬิกาและปุ่มลงเวลา
   - **ปุ่มเขียว = ลงเวลาเข้างาน** (ถ่าย selfie/อนุญาต GPS หากระบบขอ)
   - **ปุ่มแดง = ลงเวลาออกงาน**
3. ระบบบันทึกเวลาและแสดง overlay ยืนยัน (ปิดเองใน 3 วินาที)
4. ดูสรุปวันนี้และประวัติย้อนหลังได้ในหน้าเดียวกัน
5. **ขอลา**: เลือกวันที่และระบุเหตุผลในหน้าลงเวลา แล้วรอหัวหน้าอนุมัติ
6. **ประกาศจากผู้จัดการ**: ถ้ามีประกาศ จะเห็นเป็นกล่องสีเขียวในหน้าลงเวลาเหนือปุ่มสแกน QR ก่อนกดสแกน

> กดเข้างานซ้ำไม่ได้ถ้ายังไม่กดออกงาน และกดออกงานไม่ได้ถ้ายังไม่กดเข้างาน (ระบบแจ้งเตือน)

### 3.2 หัวหน้า (`/manager`)

1. เปิด `https://checkin-line-rpd8a9.freebuff.site/manager` (ต้องอยู่ใน `MANAGER_LINE_IDS`)
2. เลือกวันที่และเดือนเพื่อดูตารางเวลาเข้า/ออกของทีม
3. การ์ดสรุปด้านบน: พนักงานทั้งหมด, มาแล้ว, มาสาย, ขาด, ลา, ชั่วโมงวันนี้, ชั่วโมงรวมเดือน
4. คลิกช่องสถานะ "ขาด" หรือ "ยังไม่ลงเวลา" เพื่อบันทึกวันลา (คลิกอีกครั้งเพื่อยกเลิก)
5. เมนูจัดการ: พนักงาน, กะและเวลา, วันหยุด, คำขอลา (อนุมัติ/ไม่อนุมัติ), ตั้งค่าออฟฟิศ (พิกัด/รัศมี GPS), ตั้งค่าสแกน QR ก่อนเข้างาน, export รายงาน PDF
6. **QR ลงเวลา**: เลือกโหมด "สแกน QR ก่อนลงเวลาเข้างาน" แล้วกด "แสดง QR ลงเวลา" ให้พนักงานสแกนจากหน้าจอ รหัสจะเปลี่ยนเองทุก 60 วินาที และหลังมีคนสแกนลงเวลาสำเร็จ รหัสจะหมุนเป็นรหัสใหม่ภายใน 2 วินาที

#### วิธีตั้งประกาศใต้ QR

1. ในหน้า `/manager` หาส่วน "สแกน QR ก่อนลงเวลาเข้างาน" แล้วกด **"+ เพิ่มประกาศ"**
2. พิมพ์ข้อความ (สูงสุด 500 ตัวอักษร ขึ้นบรรทัดใหม่ได้) และติ๊ก **"ต้องกดรับทราบก่อนสแกน"** หากต้องการให้พนักงานกดรับทราบก่อนสแกน
3. เพิ่มได้สูงสุด 10 รายการ กด **"ลบ"** เพื่อลบรายการที่ไม่ต้องการ
4. กด **"บันทึกประกาศ"**
5. ข้อความจะแสดงใต้ QR ทั้งในหน้าต่าง QR ของผู้จัดการ, หน้า `/qr` บนเครื่องอื่น และหน้าลงเวลาของพนักงาน

> หน้า `/qr` ที่เปิดค้างไว้จะเปลี่ยนข้อความเองภายใน 2 วินาที ไม่ต้องรีเฟรช
> ถ้าต้องการลบประกาศทั้งหมด ให้ลบรายการให้หมดแล้วกด "บันทึกประกาศ"

#### พนักงานกดรับทราบประกาศก่อนสแกน

- ประกาศที่ติ๊ก "ต้องกดรับทราบก่อนสแกน" จะเด้งเป็นหน้าต่าง "ประกาศก่อนลงเวลา" เมื่อพนักงานเปิดหน้าลงเวลา
- หน้าต่างปิดไม่ได้จนกว่าจะกด **"รับทราบ"** และปุ่มสแกน QR จะกดไม่ได้ถ้ายังไม่กดรับทราบ
- ระบบจำว่ากดรับทราบแล้วในวันนั้น (ต้องกดใหม่ในวันถัดไป)
- เซิร์ฟเวอร์บังคับด้วย: ถ้ายังไม่กดรับทราบ จะลงเวลาเข้างานไม่ได้

#### พนักงานเห็นประกาศใต้ QR ในหน้าลงเวลาก่อนกดสแกน

- ข้อความประกาศเดียวกันจะแสดงเป็นกล่องสีเขียวในหน้าลงเวลาของพนักงาน เหนือปุ่ม "สแกน QR เพื่อลงเวลาเข้างาน"
- ถ้าเครื่องนั้นเปิดกล้องสแกนในเว็บ ประกาศจะแสดงเหนือข้อความ "ส่อง QR จากหน้าจอผู้จัดการให้อยู่ในกรอบ" ด้วย
- ถ้าไม่มีข้อความประกาศ กล่องนี้จะไม่แสดง

#### วิธีใช้ลิงก์ QR บนเครื่องอื่น (กรณีผู้จัดการไม่อยู่ที่ร้าน)

1. ผู้จัดการกด **"แสดง QR ลงเวลา"**
2. ในหน้าต่าง QR กด **"คัดลอกลิงก์ QR"** (ลิงก์รูปแบบ `https://checkin-line-rpd8a9.freebuff.site/qr?key=...`)
3. ส่งลิงก์ไปยังเครื่องที่ร้าน (เช่น แท็บเล็ตหรือมือถือเครื่องที่สอง) ผ่าน LINE
4. เปิดลิงก์ในแอป LINE หรือเบราว์เซอร์ของเครื่องนั้น หน้านี้ไม่ต้องเข้าสู่ระบบ LINE และแสดง QR ใหญ่ที่เปลี่ยนรหัสเองทุก 60 วินาที
5. เปิดหน้าค้างไว้ได้เลย พนักงานสแกน QR จากหน้าจอนั้นได้เหมือนเดิม
6. หน้านี้จะเล่นเสียง "ลงเวลาสำเร็จแล้ว" เมื่อมีการลงเวลาสำเร็จใหม่ (ต้องแตะหน้าจอหนึ่งครั้งก่อนเพื่อปลดล็อกเสียง)

> ใครมีลิงก์นี้จะเห็น QR ลงเวลาได้ ควรส่งให้เฉพาะเครื่องที่ร้านและตั้ง PIN ล็อกหน้าจอไว้
> ถ้าลิงก์หลุด ให้กด **"ยกเลิกลิงก์เดิม / สร้างลิงก์ใหม่"** ลิงก์เดิมและเครื่องที่เปิดค้างไว้จะใช้ไม่ได้ทันที แล้วคัดลอกลิงก์ใหม่ไปให้เครื่องที่ร้าน

### 3.3 แอดมิน (`/dashboard`)

- จัดการพนักงาน (เพิ่ม/แก้ไข/ลบ), กำหนดกะ, วันหยุด, ตั้งค่าเวลาเข้างานมาตรฐาน
- เพิ่ม/ลบ **ผู้จัดการ (LINE ID)**: วาง LINE user id (ขึ้นต้นด้วย `U`) แล้วกด "เพิ่มผู้จัดการ" มีผลทันทีไม่ต้อง deploy ใหม่ ผู้จัดการที่มาจากค่า `MANAGER_LINE_IDS` แก้ไขจากหน้านี้ไม่ได้
- ดู **audit log** การแก้ไขข้อมูลย้อนหลัง
- ดู **บันทึกข้อผิดพลาด (error log)** 50 รายการล่าสุดไว้ตรวจสอบปัญหา
- กดส่งแจ้งเตือนรายวันให้ทีมได้ทันที

## 4. การ Backup และกู้คืน

### 4.1 โค้ด (ทำอัตโนมัติแล้ว)

- ไฟล์สำรอง: `backups/checkin-line-backup-2026-12-30.zip` (ทุกไฟล์ที่ track ใน git ไม่รวม `.env`/`.dev.vars`)
- Git tag: `backup-2026-12-30` ชี้ที่ commit ปัจจุบันบน `main`
- สำเนาอยู่บน GitHub: `git@github.com:Postsit2/liff_log.git`

สร้างสำรองใหม่ได้ด้วย:

```sh
git archive --format=zip -o backups/checkin-line-backup-$(date +%F).zip HEAD
git tag backup-$(date +%F) && git push origin backup-$(date +%F)
```

### 4.2 ข้อมูลใน D1 (แนะนำให้ทำเป็นประจำ)

ข้อมูลผู้ใช้อยู่ใน Cloudflare D1 — สำรองด้วย Wrangler (ต้อง login และมี `database_id` จริงใน `wrangler.jsonc`):

```sh
bun x wrangler d1 export attendance-db --remote --output=backups/d1-$(date +%F).sql
```

กู้คืน:

```sh
bun x wrangler d1 execute attendance-db --remote --file=backups/d1-YYYY-MM-DD.sql
```

### 4.3 ความลับ

เก็บ `VITE_LIFF_ID`, `LINE_LOGIN_CHANNEL_ID`, `MANAGER_LINE_IDS`, `LINE_CHANNEL_ACCESS_TOKEN` ไว้ในที่ปลอดภัย เช่น password manager ของร้าน (ไม่อยู่ในไฟล์สำรองโดยตั้งใจ)

### 4.4 กู้คืนโค้ดจาก backup

```sh
git clone git@github.com:Postsit2/liff_log.git
cd liff_log && git checkout backup-2026-12-30
bun install && bun run build
```
