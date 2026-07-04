# Pranni Tech Edu Shorts Automation

Automated YouTube Shorts generation system for faceless educational videos. The stack runs n8n in Docker and connects:

- Google Sheets as the topic database
- OpenAI for script generation
- ElevenLabs for voice generation
- Creatomate for video rendering
- Google Drive for final video storage

## Architecture

```mermaid
flowchart LR
  A[Google Sheets Topics] --> B[n8n]
  B --> C[OpenAI Script]
  C --> D[ElevenLabs Voice]
  D --> E[Creatomate Render]
  E --> F[Google Drive Upload]
  F --> G[Google Sheets Status Update]
```

## Files

- `docker-compose.yml` runs n8n with persistent storage.
- `.env.example` lists required environment variables.
- `workflows/pranni-tech-edu-shorts.json` is the importable n8n workflow.
- `workflows/pranni-tech-edu-error-handler.json` logs failed executions into Google Sheets.
- `data/topic-database-schema.csv` is the Google Sheets starter schema.
- `data/error-log-schema.csv` is the optional error log sheet schema.
- `prompts/script-system.md` is the script-generation prompt contract.
- `templates/creatomate-template.json` is a starter Creatomate template spec.

## 1. Configure Environment

Copy the example file:

```bash
cp .env.example .env
```

Fill in:

- `N8N_ENCRYPTION_KEY`: a random 32+ character string.
- `N8N_BASIC_AUTH_PASSWORD`: a strong password.
- `OPENAI_API_KEY`
- `ELEVENLABS_API_KEY`
- `ELEVENLABS_VOICE_ID`
- `CREATOMATE_API_KEY`
- `CREATOMATE_TEMPLATE_ID`
- `GOOGLE_SHEET_ID`
- `GOOGLE_DRIVE_FOLDER_ID`
- `GOOGLE_AUDIO_FOLDER_ID`, optional but recommended for staged MP3 voiceovers

On Windows PowerShell, generate an encryption key with:

```powershell
[guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
```

## 2. Start n8n

```bash
docker compose up -d
```

Open n8n:

```text
http://localhost:5678
```

Use `N8N_BASIC_AUTH_USER` and `N8N_BASIC_AUTH_PASSWORD`.

## 3. Create Google Sheet

Create a Google Sheet with a tab named `Topics`.

Use these columns:

```text
topic,status,priority,audience,notes,video_url,drive_file_id,generated_title,last_generated_at,error
```

Set `status` to `ready` for topics that can be generated. The workflow picks the ready topic with the lowest priority number.

Example rows are in `data/topic-database-schema.csv`.

Create a second tab named `Errors` with these columns:

```text
timestamp,workflow,execution_id,execution_url,last_node,message
```

The error handler workflow appends failed executions there.

## 4. Configure Google Credentials in n8n

In n8n, create OAuth credentials for:

- Google Sheets
- Google Drive

Then open the imported workflow and assign those credentials to:

- `Read Topic Sheet`
- `Upload Voice To Google Drive`
- `Upload To Google Drive`
- `Update Topic Sheet`
- `Append Error Log` in the error handler workflow

## 5. Configure Creatomate

Create a 1080x1920 Creatomate template with these modifiable element names:

- `Title`
- `Captions`
- `Voiceover`

Set `CREATOMATE_TEMPLATE_ID` to the template ID.

`templates/creatomate-template.json` is a starter template reference. You can recreate it in Creatomate or adapt your own branded template.

Important: Creatomate needs a reachable audio URL. This workflow uploads the ElevenLabs MP3 to Google Drive, then passes a direct download URL to Creatomate. The audio staging folder must allow link-based downloads. For stricter production setups, use S3, Cloudinary, or another signed URL storage service instead of public Drive links.

## 6. Import Workflow

In n8n:

1. Select **Import from File**.
2. Import `workflows/pranni-tech-edu-shorts.json`.
3. Import `workflows/pranni-tech-edu-error-handler.json`.
4. Assign Google credentials.
5. Check the HTTP nodes have access to the environment variables.
6. Run **Manual Trigger** once.
7. In the main workflow settings, set **Error Workflow** to `Pranni Tech Edu - Error Handler`.
8. Activate both workflows when the test succeeds.

The schedule runs daily at 7:00 AM using `GENERIC_TIMEZONE`.

## Workflow Behavior

1. Reads the `Topics` sheet.
2. Picks the highest-priority row where `status = ready`.
3. Generates a JSON script using OpenAI.
4. Generates voiceover audio using ElevenLabs.
5. Uploads the MP3 voiceover to Google Drive as a staging asset.
6. Requests a Creatomate render.
7. Polls Creatomate every 15 seconds until the render succeeds, fails, or times out.
8. Downloads the MP4.
9. Uploads the MP4 to Google Drive.
10. Updates the source row in Google Sheets.

## Deployment Notes

For a small VPS:

```bash
git clone <your-repo-url>
cd <your-repo>
cp .env.example .env
nano .env
docker compose up -d
```

For production:

- Put n8n behind HTTPS.
- Set `N8N_HOST`, `N8N_PROTOCOL=https`, and `WEBHOOK_URL=https://your-domain/`.
- Use a long random `N8N_ENCRYPTION_KEY` before creating credentials.
- Back up the Docker volume `n8n_data`.
- Restrict Google Drive folder permissions.
- Keep the error handler workflow active so failed runs are visible in the `Errors` tab.

## Next Improvements

- Replace public Drive audio staging with S3, Cloudinary, or signed URL storage.
- Add a YouTube upload node after Drive approval.
- Add an approval column such as `approved_for_publish`.
- Add per-topic style fields like `tone`, `duration`, and `visual_style`.
- Add a thumbnail generation workflow.
