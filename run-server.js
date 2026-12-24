const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { createReadStream } = require("node:fs");
const { spawn, execFileSync } = require("node:child_process");
const extract = require("extract-zip");

const HOST_DIR = process.env.FOUNDRY_ZIP_DIR || "/host";
const APP_DIR = process.env.FOUNDRY_APP_DIR || "/opt/foundryvtt";
const VERSIONS_DIR = path.join(APP_DIR, "versions");
const DATA_DIR = process.env.FOUNDRY_DATA_DIR || "/data/foundryvtt";

const ZIP_PATTERN = /^FoundryVTT.*\.zip$/i;

// Runtime selection follows the supported Node major for each Foundry generation.
// Check the Foundry package.json engines field when updating these mappings.
const NODE_RUNTIMES = {
    10: "/opt/node/20/bin/node",
    11: "/opt/node/20/bin/node",
    12: "/opt/node/20/bin/node",
    13: "/opt/node/22/bin/node",
    14: "/opt/node/24/bin/node"
};

async function findZipFiles(directory) {
    const results = [];
    let entries;

    try {
        entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
        if (error.code === "ENOENT") return results;
        throw error;
    }

    for (const entry of entries) {
        const fullPath = path.join(directory, entry.name);

        if (entry.isDirectory()) {
            results.push(...await findZipFiles(fullPath));
        } else if (entry.isFile() && ZIP_PATTERN.test(entry.name)) {
            results.push(fullPath);
        }
    }

    return results.sort();
}

async function sha256(file) {
    const hash = crypto.createHash("sha256");

    for await (const chunk of createReadStream(file)) {
        hash.update(chunk);
    }

    return hash.digest("hex");
}

async function findNodeEntrypoint(directory) {
    const candidates = [
        path.join(directory, "main.js"),
        path.join(directory, "resources", "app", "main.js")
    ];

    for (const candidate of candidates) {
        try {
            await fs.access(candidate);
            return candidate;
        } catch {
            // Try the next supported archive layout.
        }
    }

    throw new Error(
        "Unsupported Foundry archive: no supported main.js found. " +
        "Expected main.js at the archive root or resources/app/main.js."
    );
}

async function inspectFoundry(directory) {
    const entrypoint = await findNodeEntrypoint(directory);
    const packagePath = path.join(path.dirname(entrypoint), "package.json");

    const metadata = JSON.parse(await fs.readFile(packagePath, "utf8"));
    const generation = metadata.release?.generation;
    const runtime = NODE_RUNTIMES[generation];

    if (!runtime) {
        throw new Error(
            `Unsupported Foundry generation: ${generation}. ` +
            `Supported generations: ${Object.keys(NODE_RUNTIMES).join(", ")}.`
        );
    }

    if (!metadata.version) {
        throw new Error("Foundry package.json does not declare a version.");
    }

    return { entrypoint, metadata, runtime };
}

async function installZip(source) {
    const filename = path.basename(source);
    const versionName = filename.replace(/\.zip$/i, "");

    if (!/^[a-zA-Z0-9._-]+$/.test(versionName)) {
        throw new Error(`Invalid archive filename: ${filename}`);
    }

    const destination = path.join(VERSIONS_DIR, versionName);
    const staging = path.join(VERSIONS_DIR, `.${versionName}.staging`);
    const marker = path.join(destination, ".archive-sha256");

    console.log(`Checking ${filename}...`);
    const archiveHash = await sha256(source);

    try {
        const installedHash = (await fs.readFile(marker, "utf8")).trim();
        if (installedHash === archiveHash) {
            console.log(`${versionName} is already installed.`);
            return;
        }
    } catch {
        // Not installed yet, or installed without a hash marker.
    }

    console.log(`Installing ${filename}...`);
    await fs.rm(staging, { recursive: true, force: true });
    await fs.mkdir(staging, { recursive: true });

    try {
        await extract(source, { dir: staging });

        const foundry = await inspectFoundry(staging);
        console.log(
            `Validated Foundry ${foundry.metadata.version} ` +
            `(generation ${foundry.metadata.release.generation}).`
        );

        await fs.writeFile(
            path.join(staging, ".archive-sha256"),
            `${archiveHash}\n`
        );

        // Replacement occurs only after extraction and entrypoint validation succeed.
        await fs.rm(destination, { recursive: true, force: true });
        await fs.rename(staging, destination);

        console.log(`Installed ${versionName}.`);
    } catch (error) {
        await fs.rm(staging, { recursive: true, force: true });
        throw error;
    }
}

async function selectVersion() {
    const requested = process.env.FOUNDRY_VERSION;
    const entries = await fs.readdir(VERSIONS_DIR, { withFileTypes: true });

    const versions = entries
        .filter(entry => entry.isDirectory() && !entry.name.startsWith("."))
        .map(entry => entry.name);

    if (requested) {
        if (!versions.includes(requested)) {
            throw new Error(
                `FOUNDRY_VERSION=${requested} is not installed. ` +
                `Installed versions: ${versions.join(", ") || "none"}`
            );
        }
        return requested;
    }

    if (versions.length === 0) {
        throw new Error("No Foundry versions are installed. Put a supported ZIP in the ZIP directory.");
    }

    // Compare the Foundry version from package.json, not the directory name,
    // which may or may not contain "Node".
    const found = [];
    for (const name of versions) {
        try {
            const { metadata } = await inspectFoundry(path.join(VERSIONS_DIR, name));
            found.push({ name, version: metadata.version });
        } catch (error) {
            console.error(`Skipping ${name}: ${error.message}`);
        }
    }
    if (found.length === 0) {
        throw new Error("No usable Foundry versions are installed.");
    }
    found.sort((a, b) =>
        b.version.localeCompare(a.version, undefined, { numeric: true })
    );
    return found[0].name;
}

async function main() {
    await fs.mkdir(VERSIONS_DIR, { recursive: true });
    await fs.mkdir(DATA_DIR, { recursive: true });

    console.log(`Looking for Foundry ZIP files in ${HOST_DIR}...`);
    const zipFiles = await findZipFiles(HOST_DIR);

    for (const zip of zipFiles) {
        try {
            await installZip(zip);
        } catch (error) {
            // One bad archive must not block the versions already installed.
            console.error(`Could not install ${path.basename(zip)}:`, error);
        }
    }

    const version = await selectVersion();
    const versionDir = path.join(VERSIONS_DIR, version);
    const foundry = await inspectFoundry(versionDir);

    let runtimeVersion;
    try {
        runtimeVersion = execFileSync(foundry.runtime, ["--version"], {
            encoding: "utf8"
        }).trim();
    } catch (error) {
        throw new Error(`Could not execute ${foundry.runtime}: ${error.message}`);
    }

    console.log(`Starting Foundry ${foundry.metadata.version} (${version})`);
    console.log(`Runtime: ${runtimeVersion}`);
    console.log(`Entrypoint: ${foundry.entrypoint}`);
    console.log(`Data directory: ${DATA_DIR}`);

    const child = spawn(
        foundry.runtime,
        [foundry.entrypoint, `--dataPath=${DATA_DIR}`],
        {
            cwd: path.dirname(foundry.entrypoint),
            stdio: "inherit"
        }
    );

    const forwardSignal = signal => {
        if (!child.killed) child.kill(signal);
    };

    process.on("SIGTERM", () => forwardSignal("SIGTERM"));
    process.on("SIGINT", () => forwardSignal("SIGINT"));

    child.on("error", error => {
        console.error("Failed to start Foundry:", error);
        process.exitCode = 1;
    });

    child.on("exit", (code, signal) => {
        process.exitCode = code ?? (signal ? 1 : 0);
    });
}

main().catch(error => {
    console.error("Startup failed:", error);
    process.exitCode = 1;
});
