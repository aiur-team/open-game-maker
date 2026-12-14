import { expect, it } from 'vitest';
import { localAssetResponse } from '../app-capture/open-shell.js';

it('matches games-host byte ranges for local MP4 files and preserves HEAD length', () => {
  const bytes = Buffer.from('0123456789');
  const partial = localAssetResponse(bytes, 'video/mp4', 'GET', 'bytes=2-5');
  expect(partial.status).toBe(206);
  expect(partial.body).toEqual(Buffer.from('2345'));
  expect(partial.headers).toMatchObject({
    'content-length': '4',
    'content-range': 'bytes 2-5/10',
    'accept-ranges': 'bytes',
    'x-ogm-asset-content-type': 'video/mp4',
  });
  expect(localAssetResponse(bytes, 'video/mp4', 'GET', 'bytes=-3').body).toEqual(Buffer.from('789'));
  expect(localAssetResponse(bytes, 'video/mp4', 'GET', 'bytes=20-').headers['content-range']).toBe('bytes */10');
  expect(localAssetResponse(bytes, 'video/mp4', 'GET', 'bytes=20-').status).toBe(416);
  expect(localAssetResponse(bytes, 'video/mp4', 'HEAD', 'bytes=2-5')).toMatchObject({
    status: 200,
    body: '',
    headers: { 'content-length': '10', 'accept-ranges': 'bytes' },
  });
  expect(localAssetResponse(bytes, 'text/plain', 'GET', 'bytes=2-5')).toMatchObject({ status: 200, body: bytes });
});

it('handles open, empty, reversed and malformed ranges like the games host', () => {
  const bytes = Buffer.from('0123456789');
  expect(localAssetResponse(bytes, 'video/mp4', 'GET', 'bytes=7-').body).toEqual(Buffer.from('789'));
  expect(localAssetResponse(bytes, 'video/mp4', 'GET', 'bytes=0-99').headers['content-range']).toBe('bytes 0-9/10');
  expect(localAssetResponse(bytes, 'video/mp4', 'GET', 'bytes=-0').status).toBe(416);
  expect(localAssetResponse(bytes, 'video/mp4', 'GET', 'bytes=8-3').status).toBe(416);
  expect(localAssetResponse(Buffer.alloc(0), 'video/mp4', 'GET', 'bytes=0-').status).toBe(416);
  expect(localAssetResponse(bytes, 'video/mp4', 'GET', 'bytes=2-3,5-6').status).toBe(200);
});
