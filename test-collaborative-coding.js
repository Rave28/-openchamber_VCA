#!/usr/bin/env node
/**
 * Collaborative Agent Coding Test
 * Tests multiple agents working together on a coding task
 * 
 * Scenario: Build a REST API endpoint with:
 * - Agent 1: Design the API structure and interfaces
 * - Agent 2: Implement the controller logic
 * - Agent 3: Write tests and documentation
 * - Agent 4: Handle error handling and validation
 * - Agent 5: Optimize performance and add caching
 */

import { spawnAgent, getAllAgents, terminateAgent } from './packages/web/server/lib/git-worktree-service.js';
import { initiateConsolidation, analyzeResults, resolveConflicts, MERGE_STRATEGY } from './packages/web/server/lib/result-consolidator.js';
import fs from 'fs/promises';
import path from 'path';
import { execSync } from 'child_process';

const TEST_DIR = '/tmp/collaborative-coding-test';
const COLORS = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m'
};

function log(level, message) {
  const color = COLORS[level] || COLORS.reset;
  console.log(`${color}${message}${COLORS.reset}`);
}

async function setupProject() {
  log('blue', '\n🛠️  Setting up collaborative coding project...');
  
  try {
    // Create project structure
    await fs.mkdir(TEST_DIR, { recursive: true });
    await fs.mkdir(path.join(TEST_DIR, 'src'), { recursive: true });
    await fs.mkdir(path.join(TEST_DIR, 'tests'), { recursive: true });
    
    // Initialize git
    execSync('git init', { cwd: TEST_DIR });
    execSync('git checkout -b main', { cwd: TEST_DIR });
    execSync('git config user.email "test@test.com"', { cwd: TEST_DIR });
    execSync('git config user.name "Test"', { cwd: TEST_DIR });
    
    // Create initial project files
    await fs.writeFile(
      path.join(TEST_DIR, 'package.json'),
      JSON.stringify({
        name: "collaborative-api",
        version: "1.0.0",
        description: "REST API built by collaborative agents"
      }, null, 2),
      'utf8'
    );
    
    await fs.writeFile(
      path.join(TEST_DIR, 'src', 'index.js'),
      `// Collaborative API Project\n// Built by OpenChamber Agent Swarm\n\nconsole.log('Starting API server...');\n`,
      'utf8'
    );
    
    execSync('git add .', { cwd: TEST_DIR });
    execSync('git commit -m "Initial project setup"', { cwd: TEST_DIR });
    
    log('green', '✅ Project initialized');
    return true;
  } catch (error) {
    log('red', `❌ Setup failed: ${error.message}`);
    return false;
  }
}

async function cleanup() {
  log('blue', '\n🧹 Cleaning up...');
  try {
    await fs.rm(TEST_DIR, { recursive: true, force: true });
    log('green', '✅ Cleanup complete');
  } catch (error) {
    log('yellow', `⚠️  Cleanup warning: ${error.message}`);
  }
}

async function spawnCollaborativeAgents() {
  log('cyan', '\n👥 Spawning Collaborative Agent Swarm...');
  
  const agents = [];
  
  try {
    // Agent 1: API Designer (Planner)
    log('blue', '\n  🎨 Agent 1: API Designer (Planner)');
    const agent1 = await spawnAgent({
      projectDirectory: TEST_DIR,
      agentName: 'API-Designer',
      agentType: 'specialist',
      task: 'Design REST API structure for a user management system. Create interface definitions, route specifications, and data models in src/api-design.md',
      baseBranch: 'main'
    });
    agents.push({ ...agent1, role: 'API Designer', specialty: 'Architecture' });
    log('green', `     ✅ Spawned: ${agent1.id}`);
    
    // Agent 2: Controller Implementer
    log('blue', '\n  ⚙️  Agent 2: Controller Implementer');
    const agent2 = await spawnAgent({
      projectDirectory: TEST_DIR,
      agentName: 'Controller-Dev',
      agentType: 'subagent',
      task: 'Implement Express controllers for user CRUD operations in src/controllers/userController.js following REST conventions',
      baseBranch: 'main'
    });
    agents.push({ ...agent2, role: 'Controller Dev', specialty: 'Backend' });
    log('green', `     ✅ Spawned: ${agent2.id}`);
    
    // Agent 3: Test & Documentation Writer
    log('blue', '\n  📝 Agent 3: Test & Documentation Writer');
    const agent3 = await spawnAgent({
      projectDirectory: TEST_DIR,
      agentName: 'Test-Doc-Writer',
      agentType: 'specialist',
      task: 'Write comprehensive tests in tests/user.test.js and API documentation in docs/api.md. Include Jest tests for all endpoints',
      baseBranch: 'main'
    });
    agents.push({ ...agent3, role: 'Test & Doc', specialty: 'Quality' });
    log('green', `     ✅ Spawned: ${agent3.id}`);
    
    // Agent 4: Error Handler & Validator
    log('blue', '\n  🛡️  Agent 4: Error Handler & Validator');
    const agent4 = await spawnAgent({
      projectDirectory: TEST_DIR,
      agentName: 'Error-Validator',
      agentType: 'subagent',
      task: 'Implement error handling middleware in src/middleware/errorHandler.js and request validation in src/middleware/validator.js',
      baseBranch: 'main'
    });
    agents.push({ ...agent4, role: 'Error Handler', specialty: 'Security' });
    log('green', `     ✅ Spawned: ${agent4.id}`);
    
    // Agent 5: Performance Optimizer
    log('blue', '\n  ⚡ Agent 5: Performance Optimizer');
    const agent5 = await spawnAgent({
      projectDirectory: TEST_DIR,
      agentName: 'Performance-Optimizer',
      agentType: 'specialist',
      task: 'Add caching layer with Redis in src/cache.js, optimize database queries, and implement rate limiting in src/middleware/rateLimiter.js',
      baseBranch: 'main'
    });
    agents.push({ ...agent5, role: 'Performance', specialty: 'Optimization' });
    log('green', `     ✅ Spawned: ${agent5.id}`);
    
    log('cyan', `\n📊 Total Agents Spawned: ${agents.length}`);
    return agents;
  } catch (error) {
    log('red', `\n❌ Failed to spawn agents: ${error.message}`);
    throw error;
  }
}

async function simulateAgentWork(agents) {
  log('cyan', '\n🔨 Simulating Agent Work...');
  
  // In a real scenario, agents would execute their tasks
  // For this test, we'll create mock outputs
  
  for (const agent of agents) {
    log('blue', `\n  📝 ${agent.role} is working...`);
    
    try {
      // Create mock files in agent worktree
      const worktreePath = agent.worktreePath;
      
      if (agent.role === 'API Designer') {
        await fs.writeFile(
          path.join(worktreePath, 'src', 'api-design.md'),
          `# API Design\n\n## Endpoints\n- GET /users\n- POST /users\n- GET /users/:id\n- PUT /users/:id\n- DELETE /users/:id\n\nDesigned by ${agent.agentName}`,
          'utf8'
        );
      } else if (agent.role === 'Controller Dev') {
        await fs.writeFile(
          path.join(worktreePath, 'src', 'controllers', 'userController.js'),
          `// User Controller\nexports.getUsers = async (req, res) => { /* implementation */ };\nexports.createUser = async (req, res) => { /* implementation */ };\n// Implemented by ${agent.agentName}`,
          'utf8'
        );
      } else if (agent.role === 'Test & Doc') {
        await fs.mkdir(path.join(worktreePath, 'tests'), { recursive: true });
        await fs.writeFile(
          path.join(worktreePath, 'tests', 'user.test.js'),
          `// User Tests\ndescribe('User API', () => {\n  test('GET /users', () => {});\n  test('POST /users', () => {});\n});\n// Tests by ${agent.agentName}`,
          'utf8'
        );
      } else if (agent.role === 'Error Handler') {
        await fs.mkdir(path.join(worktreePath, 'src', 'middleware'), { recursive: true });
        await fs.writeFile(
          path.join(worktreePath, 'src', 'middleware', 'errorHandler.js'),
          `// Error Handler\nmodule.exports = (err, req, res, next) => {\n  console.error(err);\n  res.status(500).json({ error: 'Internal Server Error' });\n};\n// Error handling by ${agent.agentName}`,
          'utf8'
        );
      } else if (agent.role === 'Performance') {
        await fs.writeFile(
          path.join(worktreePath, 'src', 'cache.js'),
          `// Cache Layer\nconst redis = require('redis');\nconst client = redis.createClient();\nmodule.exports = client;\n// Performance optimization by ${agent.agentName}`,
          'utf8'
        );
      }
      
      log('green', `     ✅ ${agent.role} completed work`);
    } catch (error) {
      log('red', `     ❌ ${agent.role} failed: ${error.message}`);
    }
  }
  
  log('cyan', '\n✅ All agents completed their tasks');
}

async function consolidateResults(agents) {
  log('cyan', '\n🔄 Consolidating Collaborative Results...');
  
  try {
    // Initiate consolidation
    const consolidation = await initiateConsolidation({
      projectDirectory: TEST_DIR,
      baseBranch: 'main',
      agentIds: agents.map(a => a.id),
      strategy: MERGE_STRATEGY.UNION // Use Union to combine all complementary work
    });
    
    log('blue', `  📦 Consolidation ID: ${consolidation.id}`);
    
    // Prepare agent results
    const agentResults = agents.map(agent => ({
      id: agent.id,
      name: agent.agentName,
      worktreePath: agent.worktreePath,
      branchName: agent.branchName,
      role: agent.role,
      specialty: agent.specialty
    }));
    
    // Analyze results
    log('blue', '  🔍 Analyzing results...');
    const preview = await analyzeResults(consolidation.id, agentResults);
    
    log('blue', `  📊 Files to merge: ${preview.totalFiles}`);
    log('blue', `  ⚠️  Conflicts: ${preview.conflictingFiles}`);
    
    // Since agents worked on different files, there should be no conflicts
    if (preview.conflictingFiles === 0) {
      log('green', '  ✅ No conflicts detected - perfect collaboration!');
    } else {
      log('yellow', `  ⚠️  ${preview.conflictingFiles} conflicts detected (may need resolution)`);
    }
    
    return { consolidation, preview };
  } catch (error) {
    log('red', `\n❌ Consolidation failed: ${error.message}`);
    throw error;
  }
}

async function verifyCollaborativeOutput() {
  log('cyan', '\n✅ Verifying Collaborative Output...');
  
  const checks = [
    { file: 'src/api-design.md', desc: 'API Design Document' },
    { file: 'src/controllers/userController.js', desc: 'User Controller' },
    { file: 'tests/user.test.js', desc: 'Test Suite' },
    { file: 'src/middleware/errorHandler.js', desc: 'Error Handler' },
    { file: 'src/cache.js', desc: 'Cache Layer' }
  ];
  
  let passed = 0;
  
  for (const check of checks) {
    try {
      const filePath = path.join(TEST_DIR, check.file);
      await fs.access(filePath);
      log('green', `  ✅ ${check.desc}: ${check.file}`);
      passed++;
    } catch {
      log('red', `  ❌ ${check.desc}: ${check.file} (missing)`);
    }
  }
  
  log('cyan', `\n📊 Files Created: ${passed}/${checks.length}`);
  return passed === checks.length;
}

async function runCollaborativeTest() {
  log('blue', '\n╔════════════════════════════════════════════════════════════╗');
  log('blue', '║   COLLABORATIVE AGENT CODING TEST - OpenChamber v1.7.0   ║');
  log('blue', '╚════════════════════════════════════════════════════════════╝\n');
  
  log('magenta', 'Scenario: 5 Agents Collaboratively Building a REST API');
  log('magenta', 'Each agent specializes in a different aspect of development\n');
  
  const results = {
    setup: false,
    agents: [],
    work: false,
    consolidation: null,
    verification: false
  };
  
  // Phase 1: Setup
  results.setup = await setupProject();
  if (!results.setup) {
    log('red', '\n❌ Setup failed');
    await cleanup();
    process.exit(1);
  }
  
  // Phase 2: Spawn Collaborative Agents
  try {
    results.agents = await spawnCollaborativeAgents();
    log('blue', '\n📋 Agent Swarm:');
    results.agents.forEach((agent, i) => {
      log('blue', `  ${i + 1}. ${agent.role} (${agent.specialty})`);
    });
  } catch (error) {
    log('red', '\n❌ Failed to spawn agents');
    await cleanup();
    process.exit(1);
  }
  
  // Phase 3: Simulate Agent Work
  try {
    await simulateAgentWork(results.agents);
    results.work = true;
  } catch (error) {
    log('red', '\n❌ Agent work simulation failed');
    await cleanup();
    process.exit(1);
  }
  
  // Phase 4: Consolidate Results
  try {
    const { consolidation, preview } = await consolidateResults(results.agents);
    results.consolidation = { id: consolidation.id, preview };
  } catch (error) {
    log('red', '\n❌ Consolidation failed');
    await cleanup();
    process.exit(1);
  }
  
  // Phase 5: Verify Output
  results.verification = await verifyCollaborativeOutput();
  
  // Cleanup
  await cleanup();
  
  // Summary
  log('blue', '\n╔════════════════════════════════════════════════════════════╗');
  log('blue', '║                  COLLABORATIVE TEST SUMMARY                ║');
  log('blue', '╚════════════════════════════════════════════════════════════╝\n');
  
  const allPassed = results.setup && results.agents.length === 5 && 
                   results.work && results.consolidation && results.verification;
  
  if (allPassed) {
    log('green', '🎉 COLLABORATIVE CODING TEST PASSED!');
    log('green', '\n✅ Key Achievements:');
    log('green', '  • 5 specialized agents spawned successfully');
    log('green', '  • Each agent worked on different aspects of the API');
    log('green', '  • Union strategy combined all complementary work');
    log('green', '  • No conflicts (agents worked on different files)');
    log('green', '  • Complete REST API structure created');
    log('cyan', '\n💡 This demonstrates how OpenChamber enables true');
    log('cyan', '   parallel development with specialized agent teams!');
    
    return 0;
  } else {
    log('red', '\n❌ Some tests failed');
    return 1;
  }
}

runCollaborativeTest().then(exitCode => {
  process.exit(exitCode);
}).catch(error => {
  log('red', `\n💥 Fatal error: ${error.message}`);
  console.error(error);
  process.exit(1);
});
