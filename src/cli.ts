#!/usr/bin/env node
import { DEFAULT_SPYSERP_API_BASE_URL, SpySerpRemoteMcpClient } from './client';
import { startStdioMcpServer } from './stdio';

const apiKey = (process.env.SPYSERP_API_KEY || '').trim();
const baseUrl = (process.env.SPYSERP_API_BASE_URL || DEFAULT_SPYSERP_API_BASE_URL).trim();

const client = new SpySerpRemoteMcpClient({
    apiKey,
    baseUrl,
});

const server = startStdioMcpServer({
    client,
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
});

process.on('SIGINT', () => {
    server.stop();
    process.exit(0);
});

process.on('SIGTERM', () => {
    server.stop();
    process.exit(0);
});
