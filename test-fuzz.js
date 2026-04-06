const { extract } = require('fuzzball');

const choices = [
  "Potato Bangaladesh",
  "Potato Saudi-A",
  "Potato Lebanon Matti",
  "Potato Lebanon 10kg",
  "Potato Pakistan",
  "Potato Pakistan 20kg",
  "Potato Iran Bag",
  "Dates Tunisia",
  "Dates Safawi",
  "Onion Red",
  "Grapes White"
];

console.log("Potato (Green Bag)-A 10kg:");
console.log(extract("Potato (Green Bag)-A 10kg", choices, { limit: 3 }));

console.log("\nDates Iftar:");
console.log(extract("Dates Iftar", choices, { limit: 3 }));

console.log("\nOnion Turkey CTN (Medium)-20KG:");
console.log(extract("Onion Turkey CTN (Medium)-20KG", choices, { limit: 3 }));
