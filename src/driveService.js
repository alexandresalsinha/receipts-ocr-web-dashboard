const { google } = require('googleapis');

const FOLDER_ID = process.env.DRIVE_FOLDER_ID;
const FILE_NAME = process.env.DRIVE_FILE_NAME || 'receipts_backup.json';

const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
);
oauth2Client.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });

const drive = google.drive({ version: 'v3', auth: oauth2Client });

let cache = null; // last good copy — used only as a fallback when Drive is unreachable

async function findFile() {
    const res = await drive.files.list({
        q: `name = '${FILE_NAME}' and '${FOLDER_ID}' in parents and trashed = false`,
        fields: 'files(id, name, size, modifiedTime)',
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
    });
    const file = res.data.files[0];
    if (!file) {
        throw new Error(`File "${FILE_NAME}" not found in Drive folder ${FOLDER_ID}`);
    }
    return file;
}

async function downloadJson(fileId) {
    const res = await drive.files.get(
        { fileId, alt: 'media' },
        { responseType: 'text' }
    );
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
}

// Always fetches fresh from Google Drive; the in-memory copy is only an
// offline fallback when Drive is unreachable.
async function loadDatabase() {
    try {
        const fileMeta = await findFile();
        const data = await downloadJson(fileMeta.id);
        cache = { data, fileMeta, fetchedAt: Date.now() };
        return { ...cache, stale: false };
    } catch (err) {
        if (cache) {
            // Drive unreachable — serve the last good copy and say so.
            return { ...cache, stale: true, error: err.message };
        }
        throw err;
    }
}

module.exports = { loadDatabase };
