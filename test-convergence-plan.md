# Convergence Phase Test Plan

## Objective
Test the Result Consolidator and all 6 merge strategies with various conflict scenarios.

## Test Scenarios

### Test 1: Auto Merge (No Conflicts)
- Spawn 2 agents modifying different files
- Expected: Automatic merge without conflicts

### Test 2: Same-Line Conflict Detection
- Spawn 3 agents modifying the same line in the same file
- Expected: 3 conflicts detected, user can choose strategy

### Test 3: Keep Ours Strategy
- Spawn 2 agents, select first agent's change
- Expected: First agent's version is kept

### Test 4: Keep Theirs Strategy
- Spawn 2 agents, select last agent's change
- Expected: Last agent's version is kept

### Test 5: Voting Strategy
- Spawn 3 agents with different implementations
- Expected: Most voted implementation wins

### Test 6: Union Strategy
- Spawn 2 agents with complementary changes
- Expected: Both changes combined

### Test 7: Manual Strategy
- Spawn 2 agents, manually edit the merge
- Expected: User-edited version is used

## Success Criteria
- [ ] All 6 strategies produce correct results
- [ ] Conflict detection identifies all conflicts
- [ ] Consolidation completes without errors
- [ ] Export to branch works for each strategy

## Test Execution

```javascript
// Test script: test-convergence.js
const testConvergence = async () => {
  console.log('🧪 Starting Convergence Phase Tests...\n');
  
  // Test 1: Auto Merge
  console.log('Test 1: Auto Merge (No Conflicts)');
  // ... implementation
  
  // Test 2-7: Various strategies
  // ... implementation
};

testConvergence();
```
