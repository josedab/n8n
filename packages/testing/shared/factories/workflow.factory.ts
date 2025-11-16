import { faker } from '@faker-js/faker';
import type {
	IWorkflowBase,
	INode,
	IConnections,
	IDataObject,
	IWorkflowSettings,
	ExecutionStatus,
	WorkflowExecuteMode,
} from 'n8n-workflow';

// Extended workflow type for testing (compatible with IWorkflowBase)
export type IWorkflowDb = IWorkflowBase & {
	triggerCount?: number;
	tags?: Array<{ id: string; name: string }>;
};

export interface IExecutionDb {
	id: string;
	workflowId: string;
	mode: WorkflowExecuteMode;
	status: ExecutionStatus;
	startedAt: Date;
	stoppedAt: Date | null;
	finished: boolean;
	data: {
		resultData: {
			runData: Record<string, unknown>;
			error?: {
				message: string;
			};
		};
	};
	createdAt?: Date;
	waitTill?: Date | null;
}

export interface IUser {
	id: string;
	email: string;
	firstName: string;
	lastName: string;
	role: 'user' | 'admin' | 'owner';
	createdAt: Date;
	updatedAt: Date;
}

/**
 * Factory for creating test workflow data
 */
export class WorkflowFactory {
	/**
	 * Create a basic workflow
	 */
	static create(overrides?: Partial<IWorkflowDb>): IWorkflowDb {
		return {
			id: faker.string.uuid(),
			name: faker.commerce.productName(),
			active: false,
			isArchived: false,
			nodes: [],
			connections: {},
			createdAt: new Date(),
			updatedAt: new Date(),
			settings: {},
			staticData: null,
			triggerCount: 0,
			...overrides,
		};
	}

	/**
	 * Create workflow with nodes
	 */
	static withNodes(nodeCount: number = 3): IWorkflowDb {
		const nodes: INode[] = [];
		const connections: IConnections = {};

		for (let i = 0; i < nodeCount; i++) {
			const nodeId = `node${i}`;
			nodes.push({
				id: nodeId,
				name: `${faker.hacker.verb()} ${faker.hacker.noun()}`,
				type: 'n8n-nodes-base.httpRequest',
				typeVersion: 1,
				position: [100 + i * 200, 100],
				parameters: {},
			});

			// Connect to previous node
			if (i > 0) {
				const prevNodeId = `node${i - 1}`;
				connections[prevNodeId] = {
					main: [[{ node: nodeId, type: 'main', index: 0 }]],
				};
			}
		}

		return this.create({ nodes, connections });
	}

	/**
	 * Create workflow with specific node types
	 */
	static withNodeTypes(nodeTypes: string[]): IWorkflowDb {
		const nodes: INode[] = nodeTypes.map((type, i) => ({
			id: `node${i}`,
			name: type,
			type,
			typeVersion: 1,
			position: [100 + i * 200, 100],
			parameters: {},
		}));

		return this.create({ nodes });
	}

	/**
	 * Create workflow with executions
	 */
	static withExecutions(executionCount: number = 5): IWorkflowDb & { executions: IExecutionDb[] } {
		const workflow = this.create();
		const executions = Array.from({ length: executionCount }, (_, i) =>
			ExecutionFactory.create({
				workflowId: workflow.id,
				status: i % 3 === 0 ? 'success' : 'error',
			}),
		);

		return { ...workflow, executions };
	}

	/**
	 * Create an active workflow
	 */
	static active(overrides?: Partial<IWorkflowDb>): IWorkflowDb {
		return this.create({ active: true, ...overrides });
	}

	/**
	 * Create an archived workflow
	 */
	static archived(overrides?: Partial<IWorkflowDb>): IWorkflowDb {
		return this.create({ isArchived: true, active: false, ...overrides });
	}
}

/**
 * Factory for creating test execution data
 */
export class ExecutionFactory {
	static create(overrides?: Partial<IExecutionDb>): IExecutionDb {
		const startedAt = faker.date.recent();
		const stoppedAt = faker.date.soon({ refDate: startedAt });

		return {
			id: faker.string.uuid(),
			workflowId: faker.string.uuid(),
			mode: 'manual',
			status: 'success',
			startedAt,
			stoppedAt,
			finished: true,
			data: {
				resultData: {
					runData: {},
				},
			},
			createdAt: startedAt,
			...overrides,
		};
	}

	static failed(workflowId?: string): IExecutionDb {
		return this.create({
			workflowId,
			status: 'error',
			data: {
				resultData: {
					runData: {},
					error: {
						message: faker.lorem.sentence(),
					},
				},
			},
		});
	}

	static running(workflowId?: string): IExecutionDb {
		return this.create({
			workflowId,
			status: 'running',
			finished: false,
			stoppedAt: null,
		});
	}

	static waiting(workflowId?: string): IExecutionDb {
		return this.create({
			workflowId,
			status: 'waiting',
			finished: false,
			stoppedAt: null,
			waitTill: faker.date.future(),
		});
	}

	static crashed(workflowId?: string): IExecutionDb {
		return this.create({
			workflowId,
			status: 'crashed',
			data: {
				resultData: {
					runData: {},
					error: {
						message: 'Workflow crashed unexpectedly',
					},
				},
			},
		});
	}
}

/**
 * Factory for creating test user data
 */
export class UserFactory {
	static create(overrides?: Partial<IUser>): IUser {
		return {
			id: faker.string.uuid(),
			email: faker.internet.email(),
			firstName: faker.person.firstName(),
			lastName: faker.person.lastName(),
			role: 'user',
			createdAt: new Date(),
			updatedAt: new Date(),
			...overrides,
		};
	}

	static admin(): IUser {
		return this.create({ role: 'admin' });
	}

	static owner(): IUser {
		return this.create({ role: 'owner' });
	}

	static withEmail(email: string): IUser {
		return this.create({ email });
	}
}
