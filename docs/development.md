# พัฒนา Vyn Agent

## Desktop บน Windows x64

เตรียม Node.js พร้อม npm, Rust stable รุ่น MSVC, Visual Studio Build Tools พร้อม Desktop development with C++, Windows SDK และ WebView2 Runtime

รันจากโฟลเดอร์หลักของ repository

```powershell
Set-Location desktop
npm ci
npm run app:dev
```

### ตรวจสอบก่อนส่งงาน

รันจาก desktop

```powershell
npm run build
node tools/test-context.cjs
node tools/test-context.cjs --migration
node tools/test-observability.cjs
node tools/test-local-settings.cjs
node tools/test-project-form.cjs
node tools/test-settings-navigation.cjs
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
```

ชุดทดสอบ UI ใช้ข้อมูลจำลอง ควรตรวจหน้าต่างจริงและการอัปเดตจากรุ่นก่อนบน Windows แยกด้วย

### สร้าง MSI

ใช้ PowerShell บน Windows ที่มี Windows Installer, makecab และ .NET Framework C# compiler

```powershell
npm run app:build -- --no-bundle -- --locked
.\tools\build-msi.ps1
```

ตัวติดตั้งอยู่ใน `desktop/src-tauri/target/release/bundle/msi/` เก็บ MSI ที่เผยแพร่แล้วไว้สำหรับติดตั้งซ้ำ แต่ละรุ่นใหม่ต้องปรับเวอร์ชันใน package.json, Cargo.toml, tauri.conf.json, lockfiles และ build-msi.ps1 ใช้ ProductCode ใหม่และคง UpgradeCode เดิม เผยแพร่ MSI เป็น Release asset พร้อม SHA-256

## Web และชุดทดสอบ Node.js

รันจากโฟลเดอร์หลัก ใช้ Node.js 22 ขึ้นไป

```powershell
node server.js
```

เปิด [localhost:8787](http://localhost:8787) ตั้งค่า OpenRouter ผ่านบัญชีหรือ environment variable `OPENROUTER_API_KEY` ก่อนใช้งานโมเดล

```powershell
node tests/test-smoke.js --offline
node tests/test-mock.js
node tests/test-workspace.js
```

ไฟล์ใน [history](history/) เป็นบันทึกการออกแบบรุ่นก่อน คำสั่งและพาธบางส่วนในนั้นอาจไม่ตรงกับรุ่นปัจจุบัน
