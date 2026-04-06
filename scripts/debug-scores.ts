
import * as fuzz from 'fuzzball';

const inputs = ["jack fruit", "jack fruit 2kg", "fruit"];
const targets = ["Kaka Fruit-PAC", "Jackfruit", "Pomegranate", "Fresh Fruit"];

console.log("--- Fuzzy Score Analysis ---");

inputs.forEach(input => {
    console.log(`\nInput: "${input}"`);
    targets.forEach(target => {
        const inputLower = input.toLowerCase();
        const targetLower = target.toLowerCase();

        const partial = fuzz.partial_ratio(inputLower, targetLower);
        const ratio = fuzz.ratio(inputLower, targetLower);
        const tokenSort = fuzz.token_sort_ratio(inputLower, targetLower);
        const tokenSet = fuzz.token_set_ratio(inputLower, targetLower);

        console.log(`  vs "${target}":`);
        console.log(`    Partial: ${partial}`);
        console.log(`    Ratio: ${ratio}`);
        console.log(`    Token Sort: ${tokenSort}`);
        console.log(`    Token Set: ${tokenSet}`);
    });
});
