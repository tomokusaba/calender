import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, joinSession } from "@microsoft/copilot-sdk/extension";

const extensionDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(extensionDirectory, "..", "..", "..");
const docsRoot = resolve(repositoryRoot, "docs");
const eventsPath = resolve(docsRoot, "data", "events.json");
const servers = new Map();
const allowedEventKeys = [
    "allDay",
    "calendarName",
    "end",
    "eventUrl",
    "location",
    "start",
    "title",
];
const contentTypes = new Map([
    [".css", "text/css; charset=utf-8"],
    [".html", "text/html; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
    [".svg", "image/svg+xml"],
]);

async function loadSanitizedEvents() {
    const document = JSON.parse(await readFile(eventsPath, "utf8"));
    if (!Array.isArray(document.events)) {
        throw new Error("公開イベントデータの events が配列ではありません。");
    }

    for (const event of document.events) {
        const keys = Object.keys(event).sort();
        if (keys.join("\n") !== [...allowedEventKeys].sort().join("\n")) {
            throw new Error("公開イベントデータに許可されていないフィールドがあります。");
        }
    }

    return document;
}

function resolveRequestPath(urlPath) {
    const pathname = decodeURIComponent(new URL(urlPath, "http://localhost").pathname);
    const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const filePath = resolve(docsRoot, relativePath);
    return filePath.startsWith(`${docsRoot}${sep}`) ? filePath : null;
}

async function serveFile(request, response) {
    const filePath = resolveRequestPath(request.url ?? "/");
    if (!filePath) {
        response.writeHead(403);
        response.end("Forbidden");
        return;
    }

    try {
        const fileStat = await stat(filePath);
        if (!fileStat.isFile()) {
            throw new Error("not a file");
        }
        response.writeHead(200, {
            "Cache-Control": "no-store",
            "Content-Type": contentTypes.get(extname(filePath)) ?? "application/octet-stream",
        });
        createReadStream(filePath).pipe(response);
    } catch {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Not found");
    }
}

async function startServer(instanceId) {
    const server = createServer((request, response) => {
        void serveFile(request, response);
    });
    await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    return { instanceId, revision: 0, server, url: `http://127.0.0.1:${port}/` };
}

const previewCanvas = createCanvas({
    id: "public-calendar-preview",
    displayName: "公開カレンダー",
    description: "コミット済みの安全な公開予定データだけからサイトをプレビューします。",
    actions: [
        {
            name: "list_event_counts",
            description: "公開データ内の総件数、未来枠、アーカイブ件数を返します。",
            inputSchema: { type: "object", properties: {}, additionalProperties: false },
            handler: async () => {
                const document = await loadSanitizedEvents();
                const now = Date.now();
                const windowEnd = Date.parse(document.window?.end ?? "");
                const archive = document.events.filter((event) => Date.parse(event.end) <= now).length;
                const upcoming = document.events.filter(
                    (event) => Date.parse(event.end) > now && Date.parse(event.start) < windowEnd,
                ).length;
                return {
                    archive,
                    calendarNames: [...new Set(document.events.map((event) => event.calendarName))].sort(),
                    generatedAt: document.generatedAt,
                    total: document.events.length,
                    upcoming,
                };
            },
        },
        {
            name: "refresh_preview",
            description: "公開データを再検証し、キャッシュを無効化してプレビューを再描画します。",
            inputSchema: { type: "object", properties: {}, additionalProperties: false },
            handler: async (ctx) => {
                const document = await loadSanitizedEvents();
                const entry = servers.get(ctx.instanceId);
                if (!entry) {
                    throw new Error("プレビューは開かれていません。");
                }
                entry.revision += 1;
                return {
                    instanceId: ctx.instanceId,
                    revision: entry.revision,
                    total: document.events.length,
                    url: `${entry.url}?revision=${entry.revision}`,
                };
            },
        },
    ],
    open: async (ctx) => {
        let entry = servers.get(ctx.instanceId);
        if (!entry) {
            entry = await startServer(ctx.instanceId);
            servers.set(ctx.instanceId, entry);
        }
        await loadSanitizedEvents();
        return { title: "公開予定カレンダー", url: entry.url };
    },
    onClose: async (ctx) => {
        const entry = servers.get(ctx.instanceId);
        if (!entry) {
            return;
        }
        servers.delete(ctx.instanceId);
        await new Promise((resolvePromise) => entry.server.close(resolvePromise));
    },
});

await joinSession({ canvases: { definitions: [previewCanvas] } });
