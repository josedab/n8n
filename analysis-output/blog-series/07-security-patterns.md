# Security in n8n: Authentication, Authorization, and Protection

**Analysis based on commit:** [`ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739)

## Introduction

Security is paramount for a workflow automation platform that handles sensitive credentials, executes user-defined code, and integrates with critical business systems. n8n implements defense-in-depth with multiple layers of security: authentication (who you are), authorization (what you can do), credential encryption, expression sandboxing, CSRF protection, secure headers, input validation, and comprehensive audit logging.

In this final post of our technical series, we'll explore n8n's security architecture—examining how it protects users, data, and infrastructure from common attack vectors. These patterns provide a blueprint for building secure multi-tenant SaaS applications.

Whether you're securing n8n for production, contributing security improvements, or building similar platforms, understanding these security layers is essential.

## Authentication

### Email and Password Authentication

n8n's primary authentication method uses bcrypt-hashed passwords ([`auth.controller.ts#L43-L122`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/controllers/auth.controller.ts#L43-L122)):

```typescript
// packages/cli/src/controllers/auth.controller.ts
@RestController()
export class AuthController {
  @Post('/login', { skipAuth: true, rateLimit: true })
  async login(
    req: AuthlessRequest,
    res: Response,
    @Body payload: LoginRequestDto,
  ): Promise<PublicUser | undefined> {
    const { emailOrLdapLoginId, password, mfaCode, mfaRecoveryCode } = payload;

    // Validate email format
    if (getCurrentAuthenticationMethod() === 'email' && !isEmail(emailOrLdapLoginId)) {
      throw new BadRequestError('Invalid email address');
    }

    // Attempt login
    let user = await handleEmailLogin(emailOrLdapLoginId, password);

    if (user) {
      // Check MFA if enabled
      if (user.mfaEnabled) {
        if (!mfaCode && !mfaRecoveryCode) {
          throw new AuthError('MFA Error', 998);
        }

        const isValid = await this.mfaService.validateMfa(
          user.id,
          mfaCode,
          mfaRecoveryCode,
        );

        if (!isValid) {
          throw new AuthError('Invalid MFA token or recovery code');
        }
      }

      // Issue session cookie
      this.authService.issueCookie(res, user, user.mfaEnabled, req.browserId);

      // Emit event for audit logging
      this.eventService.emit('user-logged-in', {
        user,
        authenticationMethod: 'email',
      });

      return await this.userService.toPublic(user);
    }

    // Failed login attempt
    this.eventService.emit('user-login-failed', {
      authenticationMethod: 'email',
      userEmail: emailOrLdapLoginId,
      reason: 'wrong credentials',
    });

    throw new AuthError('Wrong username or password. Do you have caps lock on?');
  }
}
```

**Security measures:**
- **bcrypt password hashing** - Slow hashing algorithm resistant to brute force
- **Rate limiting** - Prevents brute force attacks (`rateLimit: true`)
- **Generic error messages** - Doesn't reveal whether email exists
- **Audit logging** - Tracks both successful and failed login attempts

### Password Storage

```typescript
// packages/cli/src/auth/index.ts
import { hash, compare } from 'bcrypt';

export async function hashPassword(password: string): Promise<string> {
  const SALT_ROUNDS = 10;  // 2^10 iterations
  return await hash(password, SALT_ROUNDS);
}

export async function comparePassword(
  password: string,
  hashedPassword: string
): Promise<boolean> {
  return await compare(password, hashedPassword);
}
```

**bcrypt benefits:**
- **Adaptive** - Can increase rounds as hardware improves
- **Salted** - Each password gets unique salt
- **Slow** - Intentionally expensive to compute (prevents brute force)

### Multi-Factor Authentication (MFA)

n8n supports TOTP (Time-Based One-Time Password) MFA:

```typescript
// packages/cli/src/mfa/mfa.service.ts
import { authenticator } from 'otplib';

@Service()
export class MfaService {
  async enableMfa(user: User): Promise<{ secret: string; qrCode: string }> {
    // Generate secret
    const secret = authenticator.generateSecret();

    // Create QR code for authenticator apps
    const otpauthUrl = authenticator.keyuri(
      user.email,
      'n8n',
      secret
    );
    const qrCode = await QRCode.toDataURL(otpauthUrl);

    // Store secret (encrypted)
    await this.userRepository.update(user.id, {
      mfaSecret: this.cipher.encrypt(secret),
    });

    return { secret, qrCode };
  }

  async validateMfa(
    userId: string,
    token?: string,
    recoveryCode?: string
  ): Promise<boolean> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user?.mfaSecret) return false;

    // Decrypt MFA secret
    const secret = this.cipher.decrypt(user.mfaSecret);

    // Validate token
    if (token) {
      return authenticator.verify({
        token,
        secret,
        window: 1,  // Allow 1 step time skew (30s tolerance)
      });
    }

    // Validate recovery code
    if (recoveryCode && user.mfaRecoveryCodes) {
      const codes = JSON.parse(this.cipher.decrypt(user.mfaRecoveryCodes));
      const index = codes.indexOf(recoveryCode);

      if (index !== -1) {
        // Remove used recovery code
        codes.splice(index, 1);
        await this.userRepository.update(userId, {
          mfaRecoveryCodes: this.cipher.encrypt(JSON.stringify(codes)),
        });
        return true;
      }
    }

    return false;
  }
}
```

**MFA features:**
- **TOTP standard** - Works with Google Authenticator, Authy, etc.
- **Recovery codes** - One-time codes for when device is unavailable
- **Encrypted storage** - Secret and recovery codes encrypted at rest

### Single Sign-On (SSO)

n8n Enterprise supports SAML and OIDC for SSO:

```typescript
// packages/cli/src/sso.ee/saml/saml.service.ee.ts
@Service()
export class SamlService {
  async handleSamlLogin(
    profile: SamlProfile,
    loginBinding: string
  ): Promise<User> {
    const email = profile.email;

    // Find or create user
    let user = await this.userRepository.findOne({ where: { email } });

    if (!user) {
      // Auto-provision user
      user = await this.userRepository.save({
        email,
        firstName: profile.firstName,
        lastName: profile.lastName,
        role: this.getDefaultRole(),
      });

      this.eventService.emit('user-provisioned', {
        user,
        method: 'saml',
      });
    }

    // Update last login
    await this.userRepository.update(user.id, {
      lastLogin: new Date(),
    });

    return user;
  }
}
```

### Session Management

n8n uses **HTTP-only cookies** for session management:

```typescript
// packages/cli/src/auth/auth.service.ts
@Service()
export class AuthService {
  issueCookie(
    res: Response,
    user: User,
    mfaUsed: boolean,
    browserId?: string
  ): void {
    const sessionId = uuid();

    // Store session in database
    await this.sessionRepository.save({
      id: sessionId,
      userId: user.id,
      browserId,
      mfaUsed,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
    });

    // Set HTTP-only cookie
    res.cookie('n8n-auth', sessionId, {
      httpOnly: true,      // ← Prevents JavaScript access
      secure: true,        // ← HTTPS only
      sameSite: 'lax',     // ← CSRF protection
      maxAge: 7 * 24 * 60 * 60 * 1000,  // 7 days
    });
  }

  async validateSession(sessionId: string): Promise<User | null> {
    const session = await this.sessionRepository.findOne({
      where: { id: sessionId },
      relations: ['user'],
    });

    if (!session) return null;

    // Check expiration
    if (session.expiresAt < new Date()) {
      await this.sessionRepository.delete(session.id);
      return null;
    }

    // Extend session
    await this.sessionRepository.update(session.id, {
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    return session.user;
  }
}
```

**Cookie security:**
- **httpOnly** - Blocks JavaScript access (XSS protection)
- **secure** - HTTPS only (prevents interception)
- **sameSite: lax** - CSRF protection while allowing normal links
- **Sliding expiration** - Extends on activity (7 days of inactivity = logout)

## Authorization

### Role-Based Access Control (RBAC)

n8n implements fine-grained RBAC with scopes:

```typescript
// packages/@n8n/decorators/src/controller/scoped.ts
export function GlobalScope(...scopes: Scope[]) {
  return function (target: any, handlerName: string) {
    const metadata = {
      scope: { type: 'global', scopes },
    };

    controllerRegistry.registerRoute({
      handler: target[handlerName],
      metadata,
    });
  };
}

export function ProjectScope(...scopes: Scope[]) {
  return function (target: any, handlerName: string) {
    const metadata = {
      scope: { type: 'project', scopes },
    };

    controllerRegistry.registerRoute({
      handler: target[handlerName],
      metadata,
    });
  };
}
```

### Declarative Authorization

Controllers use decorators for authorization:

```typescript
@RestController('/workflows')
export class WorkflowsController {
  @Post('/')
  @ProjectScope('workflow:create')  // ← Requires 'workflow:create' scope
  async create(req: WorkflowRequest.Create) {
    const workflow = await this.workflowService.create(
      req.user,
      req.body,
      req.body.projectId
    );
    return workflow;
  }

  @Patch('/:workflowId')
  @ProjectScope('workflow:update')  // ← Requires 'workflow:update' scope
  async update(req: WorkflowRequest.Update) {
    const workflow = await this.workflowService.update(
      req.user,
      req.body,
      req.params.workflowId
    );
    return workflow;
  }

  @Delete('/:workflowId')
  @ProjectScope('workflow:delete')  // ← Requires 'workflow:delete' scope
  async delete(req: WorkflowRequest.Delete) {
    await this.workflowService.delete(req.user, req.params.workflowId);
    return { success: true };
  }

  @Get('/:workflowId/executions')
  @GlobalScope('execution:list')    // ← Global scope (not project-specific)
  async getExecutions(req: WorkflowRequest.GetExecutions) {
    return await this.executionService.getExecutions(req.params.workflowId);
  }
}
```

### Scope Hierarchy

```typescript
// Scope types
type Scope =
  | 'workflow:create'
  | 'workflow:read'
  | 'workflow:update'
  | 'workflow:delete'
  | 'workflow:execute'
  | 'credential:create'
  | 'credential:read'
  | 'credential:update'
  | 'credential:delete'
  | 'execution:read'
  | 'execution:delete'
  | 'user:create'
  | 'user:read'
  | 'user:update'
  | 'user:delete';

// Role definitions
const ROLES = {
  'global:owner': [
    'workflow:*',
    'credential:*',
    'execution:*',
    'user:*',
  ],
  'global:admin': [
    'workflow:*',
    'credential:*',
    'execution:*',
    'user:read',
  ],
  'global:member': [
    'workflow:read',
    'workflow:execute',
    'credential:read',
    'execution:read',
  ],
  'project:admin': [
    'workflow:*',
    'credential:*',
    'execution:*',
  ],
  'project:editor': [
    'workflow:create',
    'workflow:read',
    'workflow:update',
    'workflow:execute',
    'credential:read',
    'execution:read',
  ],
  'project:viewer': [
    'workflow:read',
    'execution:read',
  ],
};
```

### Programmatic Authorization

Services perform authorization checks:

```typescript
@Service()
export class WorkflowService {
  async update(
    user: User,
    workflowData: Partial<WorkflowEntity>,
    workflowId: string
  ): Promise<WorkflowEntity> {
    // Load workflow with sharing information
    const workflow = await this.workflowRepository.findOne({
      where: { id: workflowId },
      relations: ['shared', 'shared.project', 'shared.role'],
    });

    if (!workflow) {
      throw new NotFoundError('Workflow not found');
    }

    // Check if user has access
    const hasAccess = workflow.shared.some(share =>
      share.project.members.some(member =>
        member.userId === user.id &&
        member.role.scopes.includes('workflow:update')
      )
    );

    if (!hasAccess) {
      throw new ForbiddenError('You do not have permission to update this workflow');
    }

    // Update workflow
    Object.assign(workflow, workflowData);
    return await this.workflowRepository.save(workflow);
  }
}
```

## Credential Encryption

### AES-256-CBC Encryption

Credentials are encrypted at rest using AES-256-CBC ([`cipher.ts#L9-L44`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/encryption/cipher.ts#L9-L44)):

```typescript
// packages/core/src/encryption/cipher.ts
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto';

@Service()
export class Cipher {
  constructor(private readonly instanceSettings: InstanceSettings) {}

  encrypt(data: string | object, customEncryptionKey?: string): string {
    // Generate random salt
    const salt = randomBytes(8);

    // Derive key and IV from encryption key + salt
    const [key, iv] = this.getKeyAndIv(salt, customEncryptionKey);

    // Create cipher
    const cipher = createCipheriv('aes-256-cbc', key, iv);

    // Encrypt data
    const encrypted = cipher.update(
      typeof data === 'string' ? data : JSON.stringify(data)
    );

    // Return: RANDOM_BYTES + salt + encrypted + final
    return Buffer.concat([
      RANDOM_BYTES,  // Magic bytes for identification
      salt,
      encrypted,
      cipher.final(),
    ]).toString('base64');
  }

  decrypt(data: string, customEncryptionKey?: string): string {
    const input = Buffer.from(data, 'base64');

    // Extract salt
    const salt = input.subarray(8, 16);

    // Derive key and IV
    const [key, iv] = this.getKeyAndIv(salt, customEncryptionKey);

    // Decrypt
    const contents = input.subarray(16);
    const decipher = createDecipheriv('aes-256-cbc', key, iv);

    return Buffer.concat([
      decipher.update(contents),
      decipher.final(),
    ]).toString('utf-8');
  }

  private getKeyAndIv(
    salt: Buffer,
    customEncryptionKey?: string
  ): [Buffer, Buffer] {
    const encryptionKey = customEncryptionKey ?? this.instanceSettings.encryptionKey;

    // Derive key using MD5 (compatible with CryptoJS)
    const password = Buffer.concat([Buffer.from(encryptionKey, 'binary'), salt]);
    const hash1 = createHash('md5').update(password).digest();
    const hash2 = createHash('md5').update(Buffer.concat([hash1, password])).digest();
    const iv = createHash('md5').update(Buffer.concat([hash2, password])).digest();
    const key = Buffer.concat([hash1, hash2]);

    return [key, iv];
  }
}
```

**Encryption features:**
- **AES-256-CBC** - Industry-standard symmetric encryption
- **Random salts** - Each encryption uses unique salt
- **Base64 encoding** - Safe for database storage
- **Instance key** - Unique encryption key per n8n instance

### Credential Storage

```typescript
@Service()
export class CredentialsService {
  async save(
    user: User,
    credentials: ICredentialDataDecryptedObject,
    encryptedData: ICredentialsEncrypted
  ): Promise<ICredentialsDb> {
    // Encrypt credential data
    const encryptedString = this.cipher.encrypt(credentials);

    // Store in database
    const credentialEntity = await this.credentialRepository.save({
      name: encryptedData.name,
      type: encryptedData.type,
      data: encryptedString,  // ← Encrypted
      userId: user.id,
    });

    return credentialEntity;
  }

  async getData(
    credentialId: string,
    user: User
  ): Promise<ICredentialDataDecryptedObject> {
    // Load credential
    const credential = await this.credentialRepository.findOne({
      where: { id: credentialId },
    });

    // Check permissions
    if (!this.hasAccess(user, credential)) {
      throw new ForbiddenError('Access denied');
    }

    // Decrypt and return
    return JSON.parse(this.cipher.decrypt(credential.data));
  }
}
```

## Expression Sandboxing

### Blocked Globals

n8n blocks dangerous JavaScript globals in expressions ([`expression.ts#L54-L101`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/expression.ts#L54-L101)):

```typescript
// packages/workflow/src/expression.ts
export class Expression {
  static initializeGlobalContext(data: IDataObject) {
    // BLOCKED - Dangerous functions
    data.eval = {};
    data.Function = {};
    data.setTimeout = {};
    data.setInterval = {};
    data.setImmediate = {};
    data.fetch = {};
    data.XMLHttpRequest = {};
    data.Promise = {};
    data.WebAssembly = {};
    data.Proxy = {};
    data.Reflect = {};

    // ALLOWED - Safe objects
    data.Date = Date;
    data.DateTime = DateTime;  // Luxon
    data.Object = Object;
    data.Array = Array;
    data.Math = Math;
    data.Number = Number;
    data.String = String;
    data.Boolean = Boolean;
    data.RegExp = RegExp;
    data.JSON = JSON;
    data.isNaN = isNaN;
    data.parseFloat = parseFloat;
    data.parseInt = parseInt;
  }
}
```

### Additional Sandboxing

```typescript
// packages/workflow/src/expression-sandboxing.ts
export function sanitizeExpression(expr: string): string {
  // Block prototype pollution
  const prototypeAccess = /(__proto__|constructor|prototype)/gi;
  if (prototypeAccess.test(expr)) {
    throw new ExpressionError('Prototype access is not allowed');
  }

  // Block process/require access
  const processAccess = /(process|require|import|export)/gi;
  if (processAccess.test(expr)) {
    throw new ExpressionError('Process/module access is not allowed');
  }

  return expr;
}
```

**Sandboxing layers:**
1. **Blocked globals** - Removes dangerous functions
2. **Prototype protection** - Prevents prototype pollution
3. **Process blocking** - No access to Node.js internals
4. **Expression validation** - Syntax checks before evaluation

## CSRF Protection

### SameSite Cookies

Cookies use `sameSite: 'lax'` for CSRF protection:

```typescript
res.cookie('n8n-auth', sessionId, {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',  // ← CSRF protection
});
```

**How sameSite works:**
- **lax** - Cookies sent on GET requests from external sites
- **lax** - Cookies NOT sent on POST/PUT/DELETE from external sites
- **Result** - External sites can't trigger state-changing operations

### CSRF Tokens (Enterprise)

Enterprise deployments can enable additional CSRF tokens:

```typescript
@Service()
export class CsrfMiddleware {
  generateToken(req: Request, res: Response): string {
    const token = randomBytes(32).toString('hex');

    // Store in session
    req.session.csrfToken = token;

    // Also send as cookie for double-submit pattern
    res.cookie('csrf-token', token, {
      httpOnly: false,  // Must be readable by JavaScript
      secure: true,
      sameSite: 'strict',
    });

    return token;
  }

  validateToken(req: Request): boolean {
    const headerToken = req.headers['x-csrf-token'];
    const cookieToken = req.cookies['csrf-token'];
    const sessionToken = req.session.csrfToken;

    // Validate all three match
    return (
      headerToken &&
      cookieToken &&
      sessionToken &&
      headerToken === cookieToken &&
      headerToken === sessionToken
    );
  }
}
```

## Security Headers

### Helmet Configuration

n8n uses Helmet for security headers ([`server.ts#L1-L14`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/server.ts#L1-L14)):

```typescript
// packages/cli/src/server.ts
import helmet from 'helmet';

app.use(helmet({
  // Content Security Policy
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],  // Required for expressions
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'"],
      frameSrc: ["'none'"],
    },
  },

  // Strict Transport Security (force HTTPS)
  hsts: {
    maxAge: 31536000,  // 1 year
    includeSubDomains: true,
    preload: true,
  },

  // Prevent clickjacking
  frameguard: {
    action: 'deny',
  },

  // Prevent MIME sniffing
  noSniff: true,

  // XSS protection
  xssFilter: true,
}));
```

**Security headers:**
- **CSP** - Prevents XSS by controlling resource loading
- **HSTS** - Forces HTTPS connections
- **X-Frame-Options** - Prevents clickjacking
- **X-Content-Type-Options** - Prevents MIME sniffing
- **X-XSS-Protection** - Browser XSS filter

### CORS Configuration

```typescript
// packages/cli/src/middlewares/cors.ts
import cors from 'cors';

export function configureCors(app: Express, config: GlobalConfig) {
  const allowedOrigins = config.security.cors.allowedOrigins;

  app.use(cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g., mobile apps, Postman)
      if (!origin) return callback(null, true);

      // Check whitelist
      if (allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
        return callback(null, true);
      }

      callback(new Error('Not allowed by CORS'));
    },
    credentials: true,  // Allow cookies
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  }));
}
```

## Input Validation

### DTO Validation with class-validator

```typescript
import { IsEmail, IsString, MinLength, IsOptional } from 'class-validator';

export class CreateUserDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsString()
  firstName: string;

  @IsString()
  @IsOptional()
  lastName?: string;
}

// Usage in controller
@Post('/users')
async createUser(@Body user: CreateUserDto) {
  // user is validated automatically
  return await this.userService.create(user);
}
```

### SQL Injection Protection

TypeORM uses parameterized queries:

```typescript
// ❌ VULNERABLE - String concatenation
const users = await connection.query(
  `SELECT * FROM users WHERE email = '${email}'`
);

// ✅ SAFE - Parameterized query
const users = await connection.query(
  'SELECT * FROM users WHERE email = $1',
  [email]
);

// ✅ SAFE - TypeORM query builder
const users = await userRepository.find({
  where: { email },  // ← Automatically parameterized
});
```

## Audit Logging

### Event-Based Logging

```typescript
@Service()
export class AuditService {
  constructor(private readonly eventService: EventService) {
    // Subscribe to security events
    this.eventService.on('user-logged-in', this.logLogin);
    this.eventService.on('user-login-failed', this.logLoginFailure);
    this.eventService.on('workflow-created', this.logWorkflowCreate);
    this.eventService.on('workflow-updated', this.logWorkflowUpdate);
    this.eventService.on('workflow-deleted', this.logWorkflowDelete);
    this.eventService.on('credential-created', this.logCredentialCreate);
    this.eventService.on('credential-deleted', this.logCredentialDelete);
  }

  private logLogin = async ({ user, authenticationMethod }) => {
    await this.auditLogRepository.save({
      userId: user.id,
      action: 'user.login',
      details: { authenticationMethod },
      ipAddress: user.lastIp,
      timestamp: new Date(),
    });
  };

  private logLoginFailure = async ({ userEmail, reason }) => {
    await this.auditLogRepository.save({
      action: 'user.login.failed',
      details: { userEmail, reason },
      timestamp: new Date(),
    });
  };

  private logWorkflowUpdate = async ({ user, workflow }) => {
    await this.auditLogRepository.save({
      userId: user.id,
      action: 'workflow.update',
      resourceId: workflow.id,
      resourceType: 'workflow',
      details: {
        workflowName: workflow.name,
        nodeCount: workflow.nodes.length,
      },
      timestamp: new Date(),
    });
  };
}
```

### Audit Log Queries

```typescript
// Find all actions by user
const userActions = await auditLogRepository.find({
  where: { userId },
  order: { timestamp: 'DESC' },
  take: 100,
});

// Find all workflow modifications
const workflowChanges = await auditLogRepository.find({
  where: {
    resourceType: 'workflow',
    action: In(['workflow.create', 'workflow.update', 'workflow.delete']),
  },
  order: { timestamp: 'DESC' },
});

// Find failed login attempts
const failedLogins = await auditLogRepository.find({
  where: { action: 'user.login.failed' },
  order: { timestamp: 'DESC' },
});
```

## Key Takeaways

1. **Multi-layered authentication** - Email/password, MFA, SSO, with HTTP-only cookies for sessions
2. **Declarative authorization** - `@ProjectScope` and `@GlobalScope` decorators enforce RBAC
3. **AES-256-CBC encryption** - Credentials encrypted at rest with unique salts per encryption
4. **Expression sandboxing** - Blocks dangerous globals and validates expressions before evaluation
5. **CSRF protection** - SameSite cookies and optional CSRF tokens for state-changing operations
6. **Security headers** - Helmet configures CSP, HSTS, X-Frame-Options, and more
7. **Input validation** - class-validator DTOs and parameterized queries prevent injection
8. **Comprehensive audit logging** - Event-driven logging tracks all security-relevant actions

## Conclusion

This concludes our seven-part technical deep dive into n8n's architecture. We've explored:

1. **Architecture & Core Concepts** - Monorepo structure, technology stack, and design decisions
2. **Workflow Execution** - Stack-based execution, partial execution, and expression evaluation
3. **Patterns & Practices** - Dependency injection, CSR pattern, event-driven architecture
4. **Node Development** - INodeType interface, parameters, credentials, versioning
5. **Performance Optimization** - Scaling, caching, memory management, frontend optimization
6. **Frontend Architecture** - Vue 3, Pinia, canvas, design system, i18n
7. **Security Patterns** - Authentication, authorization, encryption, sandboxing, protection

n8n demonstrates how to build a complex, production-ready automation platform with maintainable code, solid architecture, and comprehensive security.

---

**Code References:**
- [AuthController](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/controllers/auth.controller.ts)
- [Cipher](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/encryption/cipher.ts)
- [Expression Sandboxing](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/expression.ts)
- [Server Configuration](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/server.ts)
- [Scoped Decorators](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/decorators)

This analysis is based on commit `ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739` from the n8n repository.
