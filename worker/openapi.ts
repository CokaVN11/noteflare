/**
 * OpenAPI 3.1 description of the public API, served at /api/v1/openapi.json.
 * Notes are plain JSON; docs/API.md describes the same shapes with examples.
 */
export function openApiSpec(origin: string) {
  const colors = ['default', 'sand', 'sage', 'sky', 'lilac', 'rose', 'clay', 'slate']
  const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
  const json = (schema: object) => ({ content: { 'application/json': { schema } } })
  const error = (description: string) => ({ description, ...json(ref('Error')) })
  const id = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }

  return {
    openapi: '3.1.0',
    info: {
      title: 'NoteFlare API',
      version: '1.0.0',
      description:
        'Plain-text Markdown notes with labels, colors, reminders and attachments. The server stores note ' +
        'content as sent and can read it. Clients need a personal access token to call the API.',
      license: { name: 'MIT' },
    },
    servers: [{ url: `${origin}/api/v1` }],
    security: [{ token: [] }],
    components: {
      securitySchemes: {
        token: {
          type: 'http',
          scheme: 'bearer',
          description: 'Personal access token (nf_…) created in NoteFlare under Account → Integrations.',
        },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: { error: { type: 'string' }, message: { type: 'string' } },
        },
        Me: {
          type: 'object',
          required: ['email', 'auth', 'scope', 'attachments'],
          properties: {
            email: { type: 'string' },
            auth: { enum: ['session', 'token'] },
            scope: { enum: ['read', 'write'] },
            attachments: { type: 'boolean', description: 'This deployment can store attachments' },
          },
        },
        NoteContent: {
          type: 'object',
          required: ['title', 'body', 'color', 'labels'],
          properties: {
            title: { type: 'string', maxLength: 1000 },
            body: { type: 'string', maxLength: 400000, description: 'Markdown' },
            color: { enum: colors },
            labels: { type: 'array', maxItems: 100, items: { type: 'string', maxLength: 200 } },
            reminder: { type: 'integer', description: 'When to remind, ms since epoch. Leave it out for no reminder.' },
            importedCreatedAt: { type: 'integer', description: 'Original creation date (ms) of a note imported from another app' },
            importedUpdatedAt: { type: 'integer', description: 'Original last-edit date (ms) of an imported note; dropped on its first edit' },
            extra: {
              type: 'object',
              description: 'Fields a newer app wrote. Send back what you got so saving does not delete them; at most 64 KB of JSON.',
            },
          },
        },
        Note: {
          allOf: [
            ref('NoteContent'),
            {
              type: 'object',
              required: ['id', 'pinned', 'archived', 'trashedAt', 'position', 'version', 'createdAt', 'updatedAt'],
              properties: {
                id: { type: 'string', format: 'uuid' },
                pinned: { type: 'boolean' },
                archived: { type: 'boolean' },
                trashedAt: { type: ['integer', 'null'], description: 'ms since epoch; null = not in trash' },
                position: { type: 'number', description: 'Sort key, higher first' },
                version: { type: 'integer', description: 'Incremented by the server on every change' },
                createdAt: { type: 'integer' },
                updatedAt: { type: 'integer', description: 'Server time (ms) of the last change; use as the sync cursor' },
              },
            },
          ],
        },
        NoteWrite: {
          allOf: [
            ref('NoteContent'),
            {
              type: 'object',
              required: ['pinned', 'archived', 'trashedAt', 'position', 'baseVersion'],
              properties: {
                pinned: { type: 'boolean' },
                archived: { type: 'boolean' },
                trashedAt: { type: ['integer', 'null'] },
                position: { type: 'number' },
                baseVersion: { type: 'integer', description: '0 to create; otherwise the version this edit is based on' },
              },
            },
          ],
        },
        SearchResponse: {
          type: 'object',
          required: ['results', 'available'],
          properties: {
            results: {
              type: 'array',
              description: 'Notes closest in meaning to the query, best first; only notes above the server’s similarity threshold',
              items: {
                type: 'object',
                required: ['id', 'score'],
                properties: {
                  id: { type: 'string', format: 'uuid' },
                  score: { type: 'number', description: 'Cosine similarity, higher is closer' },
                },
              },
            },
            available: {
              type: 'boolean',
              description: 'False (with no results and status 200) when this deployment has no Workers AI binding or Workers AI failed just now',
            },
          },
        },
        Conflict: {
          type: 'object',
          required: ['error', 'current'],
          properties: { error: { const: 'conflict' }, current: ref('Note') },
        },
      },
    },
    paths: {
      '/health': {
        get: {
          summary: 'Health check and server version (no token needed)',
          security: [],
          responses: { 200: { description: 'OK: `{ ok: true, api: "v1", version: "0.1.0" }`' } },
        },
      },
      '/version': {
        get: {
          summary: "This deployment's version and the newest NoteFlare release",
          description:
            'The server asks GitHub for the latest release at most every 6 hours. `refresh=1` skips that cache (at most once a minute). When the deployment sets UPDATE_CHECK_REPO to "off", `checkEnabled` is false and `latest` is null.',
          parameters: [{ name: 'refresh', in: 'query', required: false, schema: { type: 'string', enum: ['1'] } }],
          responses: {
            200: {
              description: 'Version information',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['version', 'checkEnabled', 'latest', 'updateAvailable', 'checkedAt'],
                    properties: {
                      version: { type: 'string', example: '0.1.0' },
                      checkEnabled: { type: 'boolean' },
                      updateAvailable: { type: 'boolean' },
                      checkedAt: { type: ['integer', 'null'], description: 'ms since epoch' },
                      canUpdate: { type: 'boolean', description: 'The web app can start the update; always false for tokens' },
                      latest: {
                        type: ['object', 'null'],
                        properties: {
                          version: { type: 'string' },
                          name: { type: 'string' },
                          url: { type: 'string', format: 'uri' },
                          publishedAt: { type: ['string', 'null'], format: 'date-time' },
                          notes: { type: 'string', description: 'Release notes in Markdown' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/me': {
        get: {
          summary: 'Who the token belongs to and what it may do',
          responses: { 200: json(ref('Me')), 401: error('Missing, unknown, revoked or expired token') },
        },
      },
      '/notes': {
        get: {
          summary: 'Notes changed after a point in time (all notes when since=0)',
          parameters: [{ name: 'since', in: 'query', schema: { type: 'integer', default: 0 } }],
          responses: { 200: json({ type: 'array', items: ref('Note') }) },
        },
      },
      '/notes/index': {
        get: {
          summary: 'Ids and versions of all notes (detect notes deleted elsewhere)',
          responses: {
            200: json({
              type: 'array',
              items: { type: 'object', properties: { id: { type: 'string' }, version: { type: 'integer' } } },
            }),
          },
        },
      },
      '/notes/{id}': {
        get: {
          summary: 'One note',
          parameters: [id],
          responses: { 200: json(ref('Note')), 404: error('No such note') },
        },
        put: {
          summary: 'Create (baseVersion 0) or update a note. Requires a write token.',
          parameters: [id],
          requestBody: { required: true, ...json(ref('NoteWrite')) },
          responses: {
            200: json(ref('Note')),
            403: error('Read-only token'),
            404: error('Note no longer exists (deleted forever)'),
            409: { description: 'The note changed since baseVersion; the current copy is returned', ...json(ref('Conflict')) },
          },
        },
        delete: {
          summary: 'Delete forever. Only notes already in the trash. Requires a write token.',
          parameters: [id],
          responses: { 204: { description: 'Deleted' }, 403: error('Read-only token'), 404: error('Not found or not in the trash') },
        },
      },
      '/notes/batch': {
        post: {
          summary: 'Create up to 40 notes in one transaction. Requires a write token.',
          requestBody: {
            required: true,
            ...json({
              type: 'object',
              required: ['notes'],
              properties: {
                notes: {
                  type: 'array',
                  maxItems: 40,
                  items: {
                    allOf: [
                      { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
                      ref('NoteWrite'),
                    ],
                  },
                },
              },
            }),
          },
          responses: { 200: { description: 'Created ids and skipped (already existing) ids' }, 403: error('Read-only token') },
        },
      },
      '/posts': {
        post: {
          summary: 'Save a shared Instagram, Facebook, TikTok or Threads post as a note. Requires a write token.',
          description:
            'The server reads the link’s public preview (caption, author, image) and saves an ordinary note labelled `Posts` and the platform. ' +
            'The body is the caption, the image and a final `[Original post](link)` line. If the preview cannot be read, the link is still saved. ' +
            'Saving a post that is already in your notes (and not in the trash) returns that note with 200.',
          requestBody: {
            required: true,
            ...json({
              type: 'object',
              required: ['url'],
              properties: {
                url: { type: 'string', maxLength: 2048, description: 'https link to a post on instagram.com, facebook.com, fb.watch, tiktok.com or threads.net / threads.com' },
                text: { type: 'string', maxLength: 10000, description: 'Used as the caption when the page has none (an iOS share sheet sends it with the link)' },
              },
            }),
          },
          responses: {
            200: { description: 'This post was already saved; the existing note', ...json({ allOf: [ref('Note'), { type: 'object', required: ['created'], properties: { created: { const: false } } }] }) },
            201: { description: 'Saved as a new note', ...json({ allOf: [ref('Note'), { type: 'object', required: ['created'], properties: { created: { const: true } } }] }) },
            400: error('Not JSON, or `unsupported_url`: not an https link on a supported platform (nothing was fetched)'),
            403: error('Read-only token'),
          },
        },
      },
      '/search': {
        get: {
          summary: 'Find notes by meaning (any language Workers AI’s multilingual embedding model reads)',
          description:
            'Each note’s title and body are embedded with Workers AI (`@cf/baai/bge-m3`) after it is saved, and a query is embedded the same way and ranked by similarity. ' +
            'This sends note text and queries to Cloudflare Workers AI. Notes in the trash never match. ' +
            'Notes that are not embedded yet (older notes, imports) are embedded a few at a time by each search; see `POST /search/reindex`.',
          parameters: [
            { name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 1, maxLength: 500 } },
            { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          ],
          responses: { 200: json(ref('SearchResponse')), 400: error('Missing, empty or too long `q`, or a bad `limit`') },
        },
      },
      '/search/reindex': {
        post: {
          summary: 'Embed the next batch (up to 20) of notes that are not searchable by meaning yet. Requires a write token.',
          description: 'Call again until `remaining` is 0. Send `{}` as JSON. With no Workers AI binding, or when it fails, answers `available: false` with status 200.',
          requestBody: { required: false, ...json({ type: 'object' }) },
          responses: {
            200: json({
              type: 'object',
              required: ['indexed', 'remaining', 'available'],
              properties: { indexed: { type: 'integer' }, remaining: { type: 'integer' }, available: { type: 'boolean' } },
            }),
            403: error('Read-only token'),
          },
        },
      },
      '/blobs/{id}': {
        get: {
          summary: 'An attachment. An image is served with its type; any other file as a download (application/octet-stream).',
          parameters: [id],
          responses: {
            200: {
              description: 'The image, or the file as a download',
              content: Object.fromEntries([...imageTypes, 'application/octet-stream'].map((t) => [t, { schema: { type: 'string', format: 'binary' } }])),
            },
            404: error('No such attachment'),
            501: error('This deployment has no attachment storage'),
          },
        },
        put: {
          summary: 'Store an attachment (at most 10 MB). Requires a write token. For a file that is not an image, send its name in X-File-Name (percent-encoded).',
          parameters: [id, { name: 'X-File-Name', in: 'header', required: false, schema: { type: 'string' } }],
          requestBody: { required: true, content: Object.fromEntries([...imageTypes, 'application/octet-stream'].map((t) => [t, { schema: { type: 'string', format: 'binary' } }])) },
          responses: {
            201: { description: 'Stored' },
            403: error('Read-only token'),
            413: error('Larger than the limit'),
            501: error('This deployment has no attachment storage'),
          },
        },
        delete: {
          summary: 'Delete an attachment. Requires a write token.',
          parameters: [id],
          responses: { 204: { description: 'Deleted' }, 403: error('Read-only token'), 501: error('This deployment has no attachment storage') },
        },
      },
    },
  }
}
