# Contributing to Unitree Support

Use this repository for code, tests and documentation. For SOP corrections, use **Guides** and **Test chat** in the administrator console. See [中文使用与运维说明](./USAGE.zh-CN.md) for review, publication and withdrawal.

## Start a change

Use Node.js 24 and npm. If you have write access, create a branch from the latest `main`. Otherwise, use a fork if the repository permits it.

```sh
git clone https://github.com/Msy-yy/Msy-yy-unitree-support.git
cd Msy-yy-unitree-support
git switch -c fix/guide-navigation
npm ci
cp -n .env.example .env.local
```

Use a branch name that describes your change. In `.env.local`, keep `SUPPORT_MODE=preview`, leave `DATABASE_URL` empty and set separate, random local values for `ADMIN_PASSWORD` and `SESSION_SECRET`. Run `npm run dev`. Open [chat](http://localhost:3000/) and [admin](http://localhost:3000/admin). See the [local demo](./README.md#try-a-local-demo-session) for example questions.

## Verify and submit

1. Add a regression test for changes to matching, publication, permissions or data handling. Use synthetic examples. Stop the development server before checking the production build.

   ```sh
   npm run typecheck
   npm test
   npm run build
   ```

2. Inspect the diff and stage only the relevant files. Keep environment files, API keys, access links, passwords, original SOPs, private screenshots, database exports and customer records out of commits, issues and pull requests.
3. Push the feature branch and open a pull request targeting `main`. Describe the problem, change, test results and any deployment steps. Include sanitized desktop and mobile screenshots for visible changes.
4. Merging into `main` triggers Vercel Production. Check the commit SHA and **Ready** status. Confirm the customer page can load the product list and open a published guide. Keep `team-testing` separate for staff-only review. Its database snapshot is maintained independently.
