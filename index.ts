/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { EquicordDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import { MediaEngineStore } from "@webpack/common";

const Native = VencordNative.pluginHelpers.LoLStreamSwitch as PluginNative<typeof import("./native")>;
const logger = new Logger("LoLStreamSwitch");

const settings = definePluginSettings({
    clientTitle: {
        type: OptionType.STRING,
        description: "Window title of the League client.",
        default: "League of Legends"
    },
    gameTitle: {
        type: OptionType.STRING,
        description: "Window title of the in-game window.",
        default: "League of Legends (TM) Client"
    }
});

let timer: ReturnType<typeof setInterval> | undefined;
let busy = false;
let sender: RTCRtpSender | null = null;
let ours: MediaStreamTrack | null = null;
let shownId: string | null = null;

function findStreamSender() {
    const roots: object[] = [];
    MediaEngineStore.getMediaEngine().eachConnection(c => roots.push(c), "stream");

    const seen = new Set<object>();
    const pcs: RTCPeerConnection[] = [];
    const walk = (o: unknown, depth: number) => {
        if (!o || typeof o !== "object" || seen.has(o) || depth > 6) return;
        seen.add(o);
        if (o instanceof RTCPeerConnection) return void pcs.push(o);
        if (o instanceof Node || o === window) return;
        let values: unknown[];
        try {
            values = Object.values(o);
        } catch {
            return;
        }
        values.forEach(v => walk(v, depth + 1));
    };
    roots.forEach(r => walk(r, 0));

    for (const pc of pcs) {
        if (pc.connectionState === "closed") continue;
        const s = pc.getSenders().find(s => s.track?.kind === "video");
        if (s) return s;
    }
    return null;
}

async function capture(sourceId: string, like: MediaStreamTrack) {
    const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: sourceId } } as MediaTrackConstraints
    });
    const track = stream.getVideoTracks()[0];
    await track.applyConstraints(like.getConstraints()).catch(e => logger.warn("Could not match stream quality", e));
    track.contentHint = like.contentHint;
    return track;
}

async function tick() {
    if (busy) return;
    busy = true;
    try {
        const s = findStreamSender();
        if (s !== sender) {
            ours?.stop();
            ours = null;
            shownId = null;
            sender = s;
        }
        if (!s?.track) return;

        const { clientTitle, gameTitle } = settings.store;
        if (!ours && s.track.label !== clientTitle && s.track.label !== gameTitle) return;

        const windows = await Native.listWindows();
        const target = windows.find(w => w.name === gameTitle) ?? windows.find(w => w.name === clientTitle);
        if (!target || target.id === shownId) return;

        if (!ours && s.track.label === target.name) {
            shownId = target.id;
            return;
        }

        const track = await capture(target.id, s.track);
        if (!ours) s.track.onended = null;
        await s.replaceTrack(track);
        ours?.stop();
        ours = track;
        shownId = target.id;
        logger.info("Stream switched to", target.name);
    } catch (e) {
        logger.error("Failed to switch stream", e);
    } finally {
        busy = false;
    }
}

export default definePlugin({
    name: "LoLStreamSwitch",
    description: "Keeps a League of Legends stream on the right window as you move between the client and a game.",
    authors: [EquicordDevs.penguinwokrs],
    settings,

    start() {
        timer = setInterval(tick, 2000);
    },

    stop() {
        clearInterval(timer);
        timer = undefined;
        sender = null;
        ours = null;
        shownId = null;
    }
});
