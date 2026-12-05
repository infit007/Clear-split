const { SplitGuardService } = require('./index');

console.log('=== SplitGuard local smoke test ===\n');

console.log('1) seedDemoData():', SplitGuardService.seedDemoData());

console.log('\n2) addExpense("Coffee run", 320, "Meera", "Meera, Zoe, Liam", "Food"):');
const added = SplitGuardService.addExpense('Coffee run', 320, 'Meera', 'Meera, Zoe, Liam', 'Food');
console.log('   expense:', added.expense);
console.log('   alerts :', added.alerts);

console.log('\n3) addExpense duplicate trigger ("Coffee run 2", 320, "Zoe", "Meera, Zoe", "Food"):');
const dup = SplitGuardService.addExpense('Coffee run 2', 320, 'Zoe', 'Meera, Zoe', 'Food');
console.log('   alerts :', dup.alerts);

console.log('\n4) getDashboardSummary(10000):');
const summary = SplitGuardService.getDashboardSummary(10000);
console.log(JSON.stringify(summary, null, 2));

console.log('\n5) deleteExpense(demo id):');
const firstId = summary.expenses[0].id;
console.log('  ', SplitGuardService.deleteExpense(firstId));

console.log('\n=== done: zero errors ===');
