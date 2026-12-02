# Google Forms — plugin untuk Claude

Hubungkan Claude dengan Google Forms milikmu: buat & edit formulir/kuis, ambil respons, ringkas dan analisis hasil, serta ekspor ke CSV.

## Isi plugin

| Komponen | Fungsi |
|---|---|
| Skill **setup-google-forms** | Panduan sekali jalan membuat OAuth client di Google Cloud dan login |
| Skill **kelola-google-forms** | Membuat form/kuis baru, menambah/mengubah/menghapus pertanyaan, membuka/menutup form |
| Skill **analisis-respons-google-forms** | Ringkasan statistik, analisis jawaban terbuka, nilai kuis, ekspor CSV |
| Server MCP **google-forms** | Server lokal (Node.js) yang memanggil Google Forms API & Drive API atas nama akunmu |

### Tools di server MCP

`auth_status`, `auth_import_credentials`, `auth_login`, `auth_logout`, `list_forms`, `get_form`, `create_form`, `add_questions`, `update_question`, `move_item`, `delete_items`, `update_form_settings`, `batch_update_raw`, `get_responses`, `summarize_responses`, `export_responses_csv`.

## Kebutuhan

- **Node.js 18 atau lebih baru** terpasang di komputer (https://nodejs.org). Tidak perlu `npm install` — server sudah dibundel jadi satu file (`server/index.mjs`).
- Akun Google dan project Google Cloud gratis dengan **Google Forms API** dan **Google Drive API** aktif, serta OAuth client bertipe **Desktop app**.

## Mulai

Setelah plugin terpasang, ketik misalnya: **"setup google forms"**. Claude akan memandu:

1. Membuat project Google Cloud, mengaktifkan Forms API & Drive API.
2. Mengatur OAuth consent screen (External) dan menambahkan emailmu sebagai test user.
3. Membuat OAuth client *Desktop app* dan mengunduh JSON-nya.
4. Mengimpor file JSON tersebut dan login lewat browser.

Kredensial dan token disimpan di folder `~/.google-forms-mcp/` (`credentials.json`, `token.json`, izin file 600). Tidak ada data yang dikirim ke pihak lain selain Google.

### Variabel lingkungan (opsional)

| Variabel | Fungsi |
|---|---|
| `GOOGLE_FORMS_CLIENT_ID` + `GOOGLE_FORMS_CLIENT_SECRET` | Pakai client ID/secret langsung alih-alih `credentials.json` |
| `GOOGLE_FORMS_CREDENTIALS` | Path lain ke file client JSON |
| `GOOGLE_FORMS_CONFIG_DIR` | Folder lain untuk menyimpan kredensial & token |

## Izin (scope) yang diminta

- `forms.body` — membuat & mengedit form
- `forms.responses.readonly` — membaca respons
- `drive.metadata.readonly` — menampilkan daftar form di Drive (hanya metadata, bukan isi file)
- `userinfo.email` — menampilkan akun yang terhubung

## Contoh perintah

- "Buatkan kuesioner kepuasan mahasiswa terhadap mata kuliah CRM, 8 pertanyaan skala 1–5 plus 2 pertanyaan terbuka."
- "Ubah form ini jadi kuis, tiap soal 10 poin: <link edit>"
- "Tutup form pendaftaran HMSI sekarang."
- "Rangkum hasil survei <link> dan buat laporan singkat."
- "Ekspor semua respons form 'Absensi Pertemuan 5' ke CSV."

## Batasan

- Pertanyaan *upload file* tidak bisa dibuat lewat API (tapi jawabannya bisa dibaca).
- Tema/warna form, menautkan spreadsheet tujuan respons, dan berbagi kolaborator dilakukan di web Google Forms.
- Jika OAuth app masih mode *Testing*, login kedaluwarsa tiap 7 hari — cukup login ulang, atau publikasikan app ke *In production*.

## Mengembangkan

Kode sumber server ada di `server/src/index.mjs`. Untuk build ulang:

```bash
cd server && npm install && npm run build
```
