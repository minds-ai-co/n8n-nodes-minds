import type { INodeProperties } from 'n8n-workflow';
import { mapRunResponse, signRunRequest } from './trigger';

const automationResource = { resource: ['automation'] };
const runAutomation = { operation: ['run'], resource: ['automation'] };
const getRuns = { operation: ['getRuns'], resource: ['automation'] };

const labelField = (kinds: string[]): INodeProperties => ({
	displayName: 'Item Label',
	name: 'itemLabel',
	type: 'string',
	default: '',
	placeholder: 'e.g. Ad 7',
	description: 'Optional short name shown with the run in Minds',
	displayOptions: { show: { ...runAutomation, itemKind: kinds } },
});

export const automationDescription: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: automationResource },
		options: [
			{
				name: 'Run',
				value: 'run',
				action: 'Run an automation',
				description:
					'Start one run of a confirmed automation with an external trigger, within the limits confirmed in Minds',
				routing: {
					request: { method: 'POST', url: '/' },
					send: { preSend: [signRunRequest] },
					output: { postReceive: [mapRunResponse] },
				},
			},
			{
				name: 'Get Runs',
				value: 'getRuns',
				action: 'Get automation runs',
				description: 'Get the runs of an automation, newest first, or one run by its ID',
				routing: {
					request: {
						method: 'GET',
						url: '=/automations/{{encodeURIComponent($parameter.automationId)}}/runs',
					},
					output: {
						postReceive: [
							{ type: 'rootProperty', properties: { property: 'data' } },
							{ type: 'rootProperty', properties: { property: 'runs' } },
							{
								type: 'filter',
								properties: {
									pass: '={{ !$parameter.runId || $responseItem.id === $parameter.runId.trim() }}',
								},
							},
						],
					},
				},
			},
		],
		// Choosing the resource never defaults to an action that spends responses.
		default: 'getRuns',
	},
	{
		displayName: 'Automation Name or ID',
		name: 'automationId',
		type: 'options',
		required: true,
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>. Lists the 100 most recently updated automations whose trigger is External; use an expression for others.',
		typeOptions: {
			loadOptions: {
				routing: {
					request: { method: 'GET', url: '/automations', qs: { limit: 100 } },
					output: {
						postReceive: [
							{ type: 'rootProperty', properties: { property: 'data' } },
							{ type: 'rootProperty', properties: { property: 'automations' } },
							{
								type: 'filter',
								properties: { pass: "={{ Boolean($responseItem.trigger && $responseItem.trigger.kind === 'external') }}" },
							},
							{
								type: 'setKeyValue',
								properties: {
									name: "={{ $responseItem.name + ' (' + $responseItem.status + ')' }}",
									value: '={{ $responseItem.id }}',
								},
							},
							{ type: 'sort', properties: { key: 'name' } },
						],
					},
				},
			},
		},
		displayOptions: { show: automationResource },
	},
	{
		displayName: 'Item Type',
		name: 'itemKind',
		type: 'options',
		options: [
			{ name: 'File', value: 'file' },
			{ name: 'No Item', value: 'none' },
			{ name: 'Text', value: 'text' },
			{ name: 'URL', value: 'url' },
		],
		default: 'none',
		description:
			'What this run evaluates. Use the type the automation accepts; an automation that needs an item refuses a run without one.',
		displayOptions: { show: runAutomation },
	},
	{
		displayName: 'URL',
		name: 'itemUrl',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'https://example.com/landing-page',
		description: 'Public http(s) URL of the page, or https URL of the file',
		displayOptions: { show: { ...runAutomation, itemKind: ['url', 'file'] } },
	},
	{
		displayName: 'Text',
		name: 'itemText',
		type: 'string',
		typeOptions: { rows: 5 },
		required: true,
		default: '',
		description: 'The text the Minds react to, up to 20,000 characters',
		displayOptions: { show: { ...runAutomation, itemKind: ['text'] } },
	},
	{
		displayName: 'File Name',
		name: 'itemName',
		type: 'string',
		default: '',
		placeholder: 'e.g. ad.png',
		displayOptions: { show: { ...runAutomation, itemKind: ['file'] } },
	},
	{
		displayName: 'MIME Type',
		name: 'itemMimeType',
		type: 'string',
		default: '',
		placeholder: 'e.g. image/png',
		displayOptions: { show: { ...runAutomation, itemKind: ['file'] } },
	},
	labelField(['url', 'text', 'file']),
	{
		displayName: 'Idempotency Key',
		name: 'idempotencyKey',
		type: 'string',
		default: '',
		placeholder: 'e.g. row-1042',
		description:
			'Recommended: a stable ID of the source event, such as a row or record ID. The same key always returns the same run, also when a failed execution is retried. Leave empty to start one run per execution, node run and item.',
		displayOptions: { show: runAutomation },
	},
	{
		displayName: 'Run ID',
		name: 'runId',
		type: 'string',
		default: '',
		description:
			'Optional ID of one run, as returned by Run. It is looked up among the 100 latest runs. Leave empty to return the latest runs.',
		displayOptions: { show: getRuns },
	},
	{
		displayName: 'Limit',
		name: 'runLimit',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: getRuns },
		routing: {
			send: {
				type: 'query',
				property: 'limit',
				// A run is looked up among the 100 latest; there is no single-run endpoint.
				value: '={{ $parameter.runId ? 100 : $value }}',
			},
		},
	},
];
