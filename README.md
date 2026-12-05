# NEET PracticeLab – personalized practice with on-device AI

No API key and no AI bill. The AI model runs **inside each user's Chrome** (WebGPU). It downloads once over the user's internet connection, Chrome caches it, and after that it runs on the device.

## What it does
* **Roles:** Super admin, EDP, Teacher, Student. Everyone signs in with **Login ID + Password** created by the Super admin.
* **Instant revocation:** the Super admin can create IDs and passwords during role creation, change any user's password, and add, delete, activate, or deactivate users. Deactivated or deleted users cannot log in, and open tabs lock immediately.
* **Bilingual practice:** generated practice MCQs, options, solutions, and explanations are produced in both **English and Hindi**.
* **New analysis:** the **question paper** and **response / OMR sheet** are mandatory; the **answer key is optional**. Documents are read in the browser (pdf.js text layer, Tesseract OCR for scans and photos). Staff confirm the extracted key and responses in a grid before grading. Grading is deterministic (+4 / −1 / 0). Without a key, the AI solves the paper twice and tags every AI answer with a confidence level.
* **Practice generation:** each incorrect or unattempted question gets a mistake analysis and **exactly 5 new MCQs** (2 similar, 2 slightly harder, 1 conceptual). Each MCQ is re-solved independently; a mismatch triggers one rewrite, and anything still failing is flagged. Correct answers get nothing.
* **Syllabus:** the server checks **neet.nta.nic.in** daily and on demand for new or changed syllabus documents and extracts the PDF text. The super admin reviews changes, can ask the AI to compare them with the chapter list, and saves the chapter list the AI uses.
* **Teachers:** review, edit, approve, reject or regenerate questions. Assign papers to students. Print PDFs. Create **share links** (paper only, or with the key) that work without signing in and can be revoked.
* **Students:** attempt assigned papers and see scores and explanations when the teacher allows. They can also make **practice papers from their own notes**: take photos with the phone camera or upload a PDF.

## Run it
```
npm install
copy .env.example .env      # set SUPERADMIN_EMAIL (and SMTP for real emails)
npm start                   # http://localhost:3000
```
Without SMTP settings, login codes are printed in the server console.

## Hardware: read this
On-device AI speed depends entirely on the user's graphics chip. Use **On-device AI → Test speed** on each machine.
* A laptop or desktop with a decent dedicated GPU (8 GB+) can run the **Best quality** model (Qwen2.5-7B) at a useful speed.
* Integrated graphics are slow. A test PC measured 4.3 tokens/s on the Light model, about 14 minutes per incorrect question.
* Small models write weaker questions than cloud AI. The verification step catches many errors, but **teachers must review before approving**.

## Going live with a link
The app must be served over **https** (WebGPU and the phone camera need it). Options:
* Host it on any Node.js host (Render, Railway, a VPS) and set `APP_URL`. Data lives in `data/db.json`, and uploads in `uploads/`. Use a persistent disk and back both up.
* Or run it on an institute PC and expose it through a tunnel (for example Cloudflare Tunnel).

## Files
* `server.js` – API, roles, sessions, share links, student portal.
* `lib/auth.js` – email codes, sessions, instant revocation.
* `lib/syllabus.js` – NTA monitor and default chapter list.
* `public/ai/` – on-device AI: `engine.js` (WebLLM), `ocr.js` (pdf.js + Tesseract), `pipeline.js` (parsing, classification, generation, verification, notes).
* `public/app.js` – all screens.
* `public/print.html` and `public/share.html` – print and share views.
