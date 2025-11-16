# Building n8n Nodes: A Complete Development Guide

**Analysis based on commit:** [`ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739)

## Introduction

n8n's extensibility is one of its defining features—with over 400 built-in integration nodes and a thriving community node ecosystem. But what makes a good node? How does n8n's node system work under the hood? How do you handle versioning, credentials, parameters, and testing?

In this comprehensive guide, we'll explore n8n's node development system from first principles. We'll examine the `INodeType` interface, dive into the parameter system, understand credential management, explore node versioning strategies, and learn testing patterns. Whether you're building nodes for internal use or publishing to the community, this guide provides the foundation you need.

## The INodeType Interface

### Core Structure

Every n8n node implements the [`INodeType` interface](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/interfaces.ts#L1743-L1756):

```typescript
// packages/workflow/src/interfaces.ts
export interface INodeType {
  description: INodeTypeDescription;
  supplyData?(this: ISupplyDataFunctions, itemIndex: number): Promise<SupplyData>;
  execute?(this: IExecuteFunctions, response?: EngineResponse): Promise<NodeOutput>;
  poll?(this: IPollFunctions): Promise<INodeExecutionData[][] | null>;
  webhook?(this: IWebhookFunctions): Promise<IWebhookResponseData>;
  methods?: {
    listSearch?: {
      [key: string]: (this: ILoadOptionsFunctions, filter?: string, paginationToken?: string) => Promise<INodeListSearchResult>;
    };
    loadOptions?: {
      [key: string]: (this: ILoadOptionsFunctions) => Promise<INodePropertyOptions[]>;
    };
  };
  webhookMethods?: {
    [key: string]: IWebhookDescription;
  };
}
```

**Method types:**
- **`execute()`** - Regular nodes that process data
- **`poll()`** - Trigger nodes that poll APIs on intervals
- **`webhook()`** - Trigger nodes that receive webhooks
- **`supplyData()`** - AI/sub-workflow nodes that provide data to other contexts
- **`methods.loadOptions`** - Dynamic parameter loading
- **`methods.listSearch`** - Searchable dropdowns

### Simple Node Example

Let's start with the [`Xml` node](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/nodes-base/nodes/Xml/Xml.node.ts) as a minimal example:

```typescript
// packages/nodes-base/nodes/Xml/Xml.node.ts
import type {
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { Builder, Parser } from 'xml2js';

export class Xml implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'XML',
    name: 'xml',
    icon: 'fa:file-code',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["mode"]==="jsonToxml" ? "JSON to XML" : "XML to JSON"}}',
    description: 'Convert data from and to XML',
    defaults: {
      name: 'XML',
      color: '#333377',
    },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    properties: [
      {
        displayName: 'Mode',
        name: 'mode',
        type: 'options',
        options: [
          {
            name: 'JSON to XML',
            value: 'jsonToxml',
            description: 'Converts data from JSON to XML',
          },
          {
            name: 'XML to JSON',
            value: 'xmlToJson',
            description: 'Converts data from XML to JSON',
          },
        ],
        default: 'xmlToJson',
      },
      {
        displayName: 'Property Name',
        name: 'dataPropertyName',
        type: 'string',
        default: 'data',
        required: true,
        description: 'Name of the property which contains the XML data',
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const returnData: INodeExecutionData[] = [];
    const mode = this.getNodeParameter('mode', 0) as string;

    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      try {
        const item = items[itemIndex];
        const dataPropertyName = this.getNodeParameter('dataPropertyName', itemIndex) as string;

        if (mode === 'xmlToJson') {
          // XML → JSON
          const xmlData = item.json[dataPropertyName] as string;
          const parser = new Parser();
          const json = await parser.parseStringPromise(xmlData);

          returnData.push({
            json,
            pairedItem: { item: itemIndex },
          });
        } else {
          // JSON → XML
          const builder = new Builder();
          const xml = builder.buildObject(item.json);

          returnData.push({
            json: { [dataPropertyName]: xml },
            pairedItem: { item: itemIndex },
          });
        }
      } catch (error) {
        if (this.continueOnFail()) {
          returnData.push({
            json: { error: error.message },
            pairedItem: { item: itemIndex },
          });
          continue;
        }
        throw error;
      }
    }

    return [returnData];
  }
}
```

**Key patterns:**
1. **Process all input items** - Loop through `this.getInputData()`
2. **Get parameters per item** - Use `this.getNodeParameter(name, itemIndex)`
3. **Track data lineage** - Set `pairedItem: { item: itemIndex }`
4. **Return nested array** - `[[items]]` for multiple output branches
5. **Handle errors gracefully** - Respect `this.continueOnFail()`

## Node Parameters: Building the UI

### Parameter Types

n8n provides rich parameter types for building node UIs:

```typescript
// packages/workflow/src/interfaces.ts
export interface INodeProperties {
  displayName: string;
  name: string;
  type:
    | 'string'
    | 'number'
    | 'boolean'
    | 'options'          // Dropdown
    | 'multiOptions'     // Multi-select
    | 'collection'       // Nested object
    | 'fixedCollection'  // Array of objects
    | 'json'             // JSON editor
    | 'dateTime'
    | 'color'
    | 'resourceLocator'  // List/ID/URL picker
    | 'notice'           // Info message
    | 'credentialsSelect'; // Credential picker

  default: NodeParameterValue;
  description?: string;
  required?: boolean;

  // Conditional display
  displayOptions?: {
    show?: { [key: string]: NodeParameterValue[] };
    hide?: { [key: string]: NodeParameterValue[] };
  };

  // Type-specific options
  options?: INodePropertyOptions[];  // For 'options' type
  typeOptions?: {
    password?: boolean;
    multipleValues?: boolean;
    loadOptions?: {
      routing?: { request?: DeclarativeRestApiSettings.HttpRequestOptions };
    };
  };
}
```

### Advanced Parameter Example

The [`HttpRequest` node](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/nodes-base/nodes/HttpRequest/V3/HttpRequestV3.node.ts) demonstrates complex parameters:

```typescript
export const mainProperties: INodeProperties[] = [
  {
    displayName: 'Method',
    name: 'method',
    type: 'options',
    options: [
      { name: 'DELETE', value: 'DELETE' },
      { name: 'GET', value: 'GET' },
      { name: 'HEAD', value: 'HEAD' },
      { name: 'PATCH', value: 'PATCH' },
      { name: 'POST', value: 'POST' },
      { name: 'PUT', value: 'PUT' },
    ],
    default: 'GET',
    description: 'The HTTP method to use',
  },
  {
    displayName: 'URL',
    name: 'url',
    type: 'string',
    default: '',
    required: true,
    description: 'The URL to make the request to',
  },
  {
    displayName: 'Authentication',
    name: 'authentication',
    type: 'options',
    options: [
      { name: 'None', value: 'none' },
      { name: 'Predefined Credential Type', value: 'predefinedCredentialType' },
      { name: 'Generic Credential Type', value: 'genericCredentialType' },
    ],
    default: 'none',
  },
  {
    displayName: 'Credential Type',
    name: 'nodeCredentialType',
    type: 'credentialsSelect',
    displayOptions: {
      show: {
        authentication: ['predefinedCredentialType'],
      },
    },
    default: '',
  },
  {
    displayName: 'Send Body',
    name: 'sendBody',
    type: 'boolean',
    displayOptions: {
      show: {
        method: ['POST', 'PUT', 'PATCH'],
      },
    },
    default: false,
    description: 'Whether the request should include a body',
  },
  {
    displayName: 'Body Parameters',
    name: 'bodyParameters',
    type: 'fixedCollection',
    typeOptions: {
      multipleValues: true,
    },
    displayOptions: {
      show: {
        sendBody: [true],
      },
    },
    default: {},
    options: [
      {
        name: 'parameter',
        displayName: 'Parameter',
        values: [
          {
            displayName: 'Name',
            name: 'name',
            type: 'string',
            default: '',
          },
          {
            displayName: 'Value',
            name: 'value',
            type: 'string',
            default: '',
          },
        ],
      },
    ],
  },
  {
    displayName: 'Options',
    name: 'options',
    type: 'collection',
    placeholder: 'Add option',
    default: {},
    options: [
      {
        displayName: 'Timeout',
        name: 'timeout',
        type: 'number',
        default: 10000,
        description: 'Maximum request duration in milliseconds',
      },
      {
        displayName: 'Redirect',
        name: 'redirect',
        type: 'options',
        options: [
          { name: 'Follow', value: 'follow' },
          { name: 'Manual', value: 'manual' },
          { name: 'Error', value: 'error' },
        ],
        default: 'follow',
      },
      {
        displayName: 'Pagination',
        name: 'pagination',
        type: 'fixedCollection',
        typeOptions: {
          multipleValues: false,
        },
        default: {},
        options: [
          {
            name: 'pagination',
            displayName: '',
            values: [
              {
                displayName: 'Pagination Mode',
                name: 'paginationMode',
                type: 'options',
                options: [
                  { name: 'Off', value: 'off' },
                  { name: 'Update a Parameter in Each Request', value: 'updateAParameterInEachRequest' },
                  { name: 'Response Contains Next URL', value: 'responseContainsNextURL' },
                ],
                default: 'off',
              },
            ],
          },
        ],
      },
    ],
  },
];
```

### Dynamic Parameters: Load Options

Nodes can load parameter options dynamically:

```typescript
export class Airtable implements INodeType {
  description: INodeTypeDescription = {
    // ...
    properties: [
      {
        displayName: 'Base',
        name: 'base',
        type: 'options',
        typeOptions: {
          loadOptionsMethod: 'getBases',  // ← Calls method below
        },
        default: '',
      },
      {
        displayName: 'Table',
        name: 'table',
        type: 'options',
        typeOptions: {
          loadOptionsMethod: 'getTables',
          loadOptionsDependsOn: ['base'],  // ← Reload when base changes
        },
        default: '',
      },
    ],
  };

  methods = {
    loadOptions: {
      // Called when UI needs to populate "Base" dropdown
      async getBases(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
        const credentials = await this.getCredentials('airtableApi');
        const response = await this.helpers.httpRequest({
          method: 'GET',
          url: `https://api.airtable.com/v0/meta/bases`,
          headers: {
            Authorization: `Bearer ${credentials.apiKey}`,
          },
        });

        return response.bases.map((base: { id: string; name: string }) => ({
          name: base.name,
          value: base.id,
        }));
      },

      // Called when UI needs to populate "Table" dropdown
      async getTables(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
        const credentials = await this.getCredentials('airtableApi');
        const baseId = this.getNodeParameter('base') as string;

        const response = await this.helpers.httpRequest({
          method: 'GET',
          url: `https://api.airtable.com/v0/meta/bases/${baseId}/tables`,
          headers: {
            Authorization: `Bearer ${credentials.apiKey}`,
          },
        });

        return response.tables.map((table: { id: string; name: string }) => ({
          name: table.name,
          value: table.id,
        }));
      },
    },
  };
}
```

### Resource Locator: Advanced Selection

The `resourceLocator` type provides powerful resource selection:

```typescript
{
  displayName: 'Channel',
  name: 'channelId',
  type: 'resourceLocator',
  default: { mode: 'list', value: '' },
  description: 'The Slack channel to post to',
  modes: [
    {
      displayName: 'From List',
      name: 'list',
      type: 'list',
      typeOptions: {
        searchListMethod: 'channelSearch',  // ← Searchable list
        searchable: true,
      },
    },
    {
      displayName: 'By ID',
      name: 'id',
      type: 'string',
      validation: [
        {
          type: 'regex',
          properties: {
            regex: '[a-zA-Z0-9]{2,}',
            errorMessage: 'Not a valid Slack Channel ID',
          },
        },
      ],
      placeholder: 'C123456',
    },
    {
      displayName: 'By URL',
      name: 'url',
      type: 'string',
      extractValue: {
        type: 'regex',
        regex: 'https://[^.]+.slack.com/archives/([a-zA-Z0-9]{2,})',
      },
      validation: [
        {
          type: 'regex',
          properties: {
            regex: 'https://[^.]+.slack.com/archives/[a-zA-Z0-9]{2,}',
            errorMessage: 'Not a valid Slack Channel URL',
          },
        },
      ],
    },
  ],
}
```

## Credential System

### Defining Credentials

Credentials are defined separately from nodes ([`HttpBasicAuth.credentials.ts`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/nodes-base/credentials/HttpBasicAuth.credentials.ts)):

```typescript
// packages/nodes-base/credentials/HttpBasicAuth.credentials.ts
import type { ICredentialType, INodeProperties } from 'n8n-workflow';

export class HttpBasicAuth implements ICredentialType {
  name = 'httpBasicAuth';
  displayName = 'Basic Auth';
  documentationUrl = 'httprequest';
  genericAuth = true;  // ← Can be used with any node
  icon = 'node:n8n-nodes-base.httpRequest';

  properties: INodeProperties[] = [
    {
      displayName: 'User',
      name: 'user',
      type: 'string',
      default: '',
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string',
      typeOptions: {
        password: true,  // ← Masked in UI
      },
      default: '',
    },
  ];
}
```

### OAuth2 Credentials

OAuth2 credentials are more complex:

```typescript
export class GoogleOAuth2Api implements ICredentialType {
  name = 'googleOAuth2Api';
  extends = ['oAuth2Api'];  // ← Inherit base OAuth2 fields
  displayName = 'Google OAuth2 API';
  documentationUrl = 'google';
  icon = 'file:Google.svg';

  properties: INodeProperties[] = [
    {
      displayName: 'Grant Type',
      name: 'grantType',
      type: 'hidden',
      default: 'authorizationCode',
    },
    {
      displayName: 'Authorization URL',
      name: 'authUrl',
      type: 'hidden',
      default: 'https://accounts.google.com/o/oauth2/v2/auth',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden',
      default: 'https://oauth2.googleapis.com/token',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'string',
      default: 'https://www.googleapis.com/auth/drive.file',
    },
    {
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden',
      default: 'access_type=offline&prompt=consent',
    },
  ];
}
```

### Using Credentials in Nodes

```typescript
export class HttpRequestV3 implements INodeType {
  description: INodeTypeDescription = {
    credentials: [
      {
        name: 'httpBasicAuth',
        required: true,
        displayOptions: {
          show: {
            authentication: ['basicAuth'],
          },
        },
      },
      {
        name: 'oAuth2Api',
        required: true,
        displayOptions: {
          show: {
            authentication: ['oAuth2'],
          },
        },
      },
    ],
    // ...
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    // Get credentials
    const credentials = await this.getCredentials('httpBasicAuth');

    // Use in request
    const response = await this.helpers.httpRequest({
      method: 'GET',
      url: 'https://api.example.com/data',
      auth: {
        username: credentials.user as string,
        password: credentials.password as string,
      },
    });

    return [[{ json: response }]];
  }
}
```

### Credential Testing

Credentials can define test requests:

```typescript
export class SlackApi implements ICredentialType {
  name = 'slackApi';
  displayName = 'Slack API';

  properties: INodeProperties[] = [
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
    },
  ];

  // Test credential validity
  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://slack.com/api',
      url: '/auth.test',
      headers: {
        Authorization: '=Bearer {{$credentials.accessToken}}',
      },
    },
  };
}
```

## Node Versioning

### Why Versioning Matters

Workflows store the **exact node version** they use. When you update a node, existing workflows must continue working. n8n achieves this through **node versioning**.

### Single Version Nodes

Simple nodes have one version:

```typescript
export class Xml implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'XML',
    name: 'xml',
    version: 1,  // ← Single version
    // ...
  };
}
```

### Multi-Version Nodes

Nodes can support multiple versions:

```typescript
export class HttpRequestV3 implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'HTTP Request',
    name: 'httpRequest',
    version: [3, 4, 4.1, 4.2, 4.3],  // ← Supports versions 3-4.3
    // Parameters and behavior vary by version
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const nodeVersion = this.getNode().typeVersion;

    if (nodeVersion >= 4) {
      // New behavior for v4+
    } else {
      // Legacy behavior for v3
    }
  }
}
```

### Versioned Node Classes

Complex nodes use separate classes per version:

```
packages/nodes-base/nodes/Airtable/
  Airtable.node.ts          ← Latest version (v2)
  v1/
    AirtableV1.node.ts      ← Legacy version
  v2/
    AirtableV2.node.ts      ← Current version
```

```typescript
// packages/nodes-base/nodes/Airtable/Airtable.node.ts
import { AirtableV2 } from './v2/AirtableV2.node';

export class Airtable extends AirtableV2 {
  // Simply extends latest version for backward compatibility
}
```

```typescript
// packages/nodes-base/nodes/Airtable/v2/AirtableV2.node.ts
export class AirtableV2 implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Airtable',
    name: 'airtable',
    version: [2, 2.1],
    description: 'Read, update, write and delete data from Airtable',
    // ... modern parameters
  };
}
```

```typescript
// packages/nodes-base/nodes/Airtable/v1/AirtableV1.node.ts
export class AirtableV1 implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Airtable',
    name: 'airtable',
    version: 1,
    description: 'Read, update, write and delete data from Airtable',
    // ... legacy parameters (unchanged)
  };

  // Legacy execute logic (unchanged)
  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    // Original implementation
  }
}
```

**Benefits:**
- Existing workflows never break
- New workflows get latest features
- Each version's code is isolated
- Easy to deprecate old versions

## Common Node Patterns

### HTTP Request Pattern

Most API nodes follow this pattern:

```typescript
export class ExampleApi implements INodeType {
  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const returnData: INodeExecutionData[] = [];
    const credentials = await this.getCredentials('exampleApi');

    for (let i = 0; i < items.length; i++) {
      const resource = this.getNodeParameter('resource', i) as string;
      const operation = this.getNodeParameter('operation', i) as string;

      let responseData;

      if (resource === 'user') {
        if (operation === 'get') {
          const userId = this.getNodeParameter('userId', i) as string;
          responseData = await this.helpers.httpRequest({
            method: 'GET',
            url: `https://api.example.com/users/${userId}`,
            headers: {
              Authorization: `Bearer ${credentials.apiKey}`,
            },
          });
        } else if (operation === 'create') {
          const body = {
            name: this.getNodeParameter('name', i) as string,
            email: this.getNodeParameter('email', i) as string,
          };
          responseData = await this.helpers.httpRequest({
            method: 'POST',
            url: `https://api.example.com/users`,
            headers: {
              Authorization: `Bearer ${credentials.apiKey}`,
            },
            body,
          });
        }
      }

      returnData.push({
        json: responseData,
        pairedItem: { item: i },
      });
    }

    return [returnData];
  }
}
```

### Pagination Pattern

Handle paginated API responses:

```typescript
async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
  const items = this.getInputData();
  const returnData: INodeExecutionData[] = [];
  const returnAll = this.getNodeParameter('returnAll', 0) as boolean;
  const limit = this.getNodeParameter('limit', 0, 100) as number;

  for (let i = 0; i < items.length; i++) {
    let responseData;
    let page = 1;
    const allItems: IDataObject[] = [];

    do {
      responseData = await this.helpers.httpRequest({
        method: 'GET',
        url: 'https://api.example.com/items',
        qs: {
          page,
          per_page: 100,
        },
      });

      allItems.push(...responseData.items);

      if (!returnAll && allItems.length >= limit) {
        break;
      }

      page++;
    } while (responseData.items.length > 0);

    const items = returnAll ? allItems : allItems.slice(0, limit);

    items.forEach((item) => {
      returnData.push({
        json: item,
        pairedItem: { item: i },
      });
    });
  }

  return [returnData];
}
```

### Binary Data Pattern

Handle file uploads/downloads:

```typescript
async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
  const items = this.getInputData();
  const returnData: INodeExecutionData[] = [];
  const operation = this.getNodeParameter('operation', 0) as string;

  for (let i = 0; i < items.length; i++) {
    if (operation === 'download') {
      const response = await this.helpers.httpRequest({
        method: 'GET',
        url: 'https://api.example.com/file/123',
        encoding: null,  // ← Get as binary
      });

      const binaryData = await this.helpers.prepareBinaryData(
        Buffer.from(response),
        'file.pdf',
        'application/pdf'
      );

      returnData.push({
        json: {},
        binary: { data: binaryData },
        pairedItem: { item: i },
      });
    } else if (operation === 'upload') {
      const binaryPropertyName = this.getNodeParameter('binaryPropertyName', i) as string;
      const binaryData = this.helpers.assertBinaryData(i, binaryPropertyName);
      const buffer = await this.helpers.getBinaryDataBuffer(i, binaryPropertyName);

      const formData = {
        file: {
          value: buffer,
          options: {
            filename: binaryData.fileName,
            contentType: binaryData.mimeType,
          },
        },
      };

      await this.helpers.httpRequest({
        method: 'POST',
        url: 'https://api.example.com/upload',
        formData,
      });

      returnData.push({
        json: { success: true },
        pairedItem: { item: i },
      });
    }
  }

  return [returnData];
}
```

### Batch Processing Pattern

Process items in batches to respect rate limits:

```typescript
async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
  const items = this.getInputData();
  const returnData: INodeExecutionData[] = [];
  const batchSize = this.getNodeParameter('batchSize', 0, 10) as number;

  // Process in batches
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);

    // Send batch request
    const responseData = await this.helpers.httpRequest({
      method: 'POST',
      url: 'https://api.example.com/batch',
      body: {
        requests: batch.map((item) => ({
          id: item.json.id,
          data: item.json.data,
        })),
      },
    });

    // Map responses back to items
    responseData.results.forEach((result: any, index: number) => {
      returnData.push({
        json: result,
        pairedItem: { item: i + index },
      });
    });

    // Rate limiting: wait between batches
    if (i + batchSize < items.length) {
      await this.helpers.sleep(1000);  // Wait 1 second
    }
  }

  return [returnData];
}
```

## Testing Nodes

### Unit Testing

Test nodes in isolation:

```typescript
// packages/nodes-base/nodes/Xml/Xml.node.test.ts
import { Xml } from './Xml.node';
import type { IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { mock } from 'jest-mock-extended';

describe('Xml Node', () => {
  let xml: Xml;
  let mockExecuteFunctions: IExecuteFunctions;

  beforeEach(() => {
    xml = new Xml();
    mockExecuteFunctions = mock<IExecuteFunctions>();
  });

  it('should convert XML to JSON', async () => {
    const inputData: INodeExecutionData[] = [
      {
        json: {
          data: '<root><name>John</name></root>',
        },
      },
    ];

    mockExecuteFunctions.getInputData.mockReturnValue(inputData);
    mockExecuteFunctions.getNodeParameter
      .mockReturnValueOnce('xmlToJson')  // mode
      .mockReturnValueOnce('data');      // dataPropertyName

    const result = await xml.execute.call(mockExecuteFunctions);

    expect(result[0][0].json).toEqual({
      root: { name: ['John'] },
    });
  });
});
```

### Integration Testing with Workflow JSON

Test nodes in realistic workflow scenarios:

```typescript
import { executeWorkflow } from '@test/integration/nodes';
import * as nock from 'nock';

describe('HttpRequest Node Integration', () => {
  it('should make GET request with Basic Auth', async () => {
    nock('https://api.example.com')
      .get('/users/123')
      .basicAuth({ user: 'testuser', pass: 'testpass' })
      .reply(200, { id: 123, name: 'John Doe' });

    const workflow = {
      nodes: [
        {
          name: 'Start',
          type: 'n8n-nodes-base.start',
          parameters: {},
          position: [100, 200],
        },
        {
          name: 'HTTP Request',
          type: 'n8n-nodes-base.httpRequest',
          typeVersion: 3,
          parameters: {
            method: 'GET',
            url: 'https://api.example.com/users/123',
            authentication: 'basicAuth',
          },
          credentials: {
            httpBasicAuth: {
              id: 'test-cred',
              name: 'Test Basic Auth',
            },
          },
          position: [300, 200],
        },
      ],
      connections: {
        Start: {
          main: [[{ node: 'HTTP Request', type: 'main', index: 0 }]],
        },
      },
    };

    const result = await executeWorkflow(workflow, {
      credentials: {
        'test-cred': {
          user: 'testuser',
          password: 'testpass',
        },
      },
    });

    expect(result.finished).toBe(true);
    const nodeData = result.data.resultData.runData['HTTP Request'][0].data.main[0][0];
    expect(nodeData.json).toEqual({ id: 123, name: 'John Doe' });
  });
});
```

## Publishing Community Nodes

### Package Structure

Community nodes follow this structure:

```
n8n-nodes-example/
  nodes/
    ExampleNode/
      ExampleNode.node.ts
      ExampleNode.node.json      ← Node metadata
      icon.svg
  credentials/
    ExampleApi.credentials.ts
    ExampleApi.credentials.json
  package.json
  README.md
```

### package.json Configuration

```json
{
  "name": "n8n-nodes-example",
  "version": "1.0.0",
  "description": "n8n node for Example API",
  "keywords": ["n8n-community-node-package"],
  "license": "MIT",
  "n8n": {
    "n8nNodesApiVersion": 1,
    "credentials": [
      "credentials/ExampleApi.credentials.js"
    ],
    "nodes": [
      "nodes/ExampleNode/ExampleNode.node.js"
    ]
  },
  "dependencies": {
    "n8n-workflow": "^1.0.0"
  },
  "devDependencies": {
    "@types/node": "^18.0.0",
    "typescript": "^5.0.0"
  }
}
```

### Publishing Checklist

1. **Test thoroughly** - Use workflow JSON tests
2. **Document parameters** - Add descriptions to all parameters
3. **Handle errors** - Use `NodeApiError` and `NodeOperationError`
4. **Support `continueOnFail`** - Don't throw errors when enabled
5. **Add icon** - SVG icon for node appearance
6. **Write README** - Installation and usage instructions
7. **Publish to npm** - `npm publish`
8. **Submit to n8n** - Add to community nodes registry

## Key Takeaways

1. **INodeType interface** defines node structure: description, execute(), poll(), webhook(), etc.
2. **Rich parameter system** supports dynamic UIs with conditional display, load options, and resource locators
3. **Credential system** separates authentication from nodes, supports OAuth2, and includes testing
4. **Node versioning** ensures backward compatibility—existing workflows never break
5. **Common patterns** (HTTP requests, pagination, binary data, batching) simplify development
6. **Testing strategies** include unit tests with mocks and integration tests with workflow JSON
7. **Community nodes** extend n8n with consistent package structure and npm distribution

## What's Next

In the next post, we'll explore **performance optimization in n8n**—examining current bottlenecks, optimization strategies, scaling architecture, memory management, and frontend performance patterns.

---

**Code References:**
- [INodeType interface](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/interfaces.ts#L1743)
- [Xml node example](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/nodes-base/nodes/Xml/Xml.node.ts)
- [HttpRequest node](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/nodes-base/nodes/HttpRequest/V3/HttpRequestV3.node.ts)
- [Credential types](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/nodes-base/credentials)
- [Community Nodes Documentation](https://docs.n8n.io/integrations/community-nodes/)

This analysis is based on commit `ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739` from the n8n repository.
