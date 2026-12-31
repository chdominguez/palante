// Plain JavaScript, so an old Node can say what is wrong instead of failing to read the rest.
if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error(`Node 24 or later is needed, and this is ${process.version}. Get it from https://nodejs.org and run this again`)
  process.exit(1)
}
process.argv.splice(2, 0, 'setup')
import('./src/cli.ts')
