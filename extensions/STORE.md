# Set up a Git store for Better T3 Code

A Git store is a repository with one folder per extension. Copy these folders to a private or public repository your project server can read. T3 needs no central index. T3 discovers each `extension.json` below the selected directory.

## Connect a repository

1. Open **Extensions** and select the environment that holds your project.
2. Open **Sources** and choose **Add Git repository**.
3. Enter a display name and the Git URL. Use HTTPS, `ssh://git@example.org:2222/team/store.git` or `git@example.org:team/store.git`.
4. Leave the branch empty to follow the default branch. For a store inside a larger repository, enter a relative directory such as `extensions`.
5. Test the connection and save the source. Check the commit, package count and any warnings.

Git uses the selected server's SSH agent or HTTPS credential helper. Set up read access and verify the host key on that server first. Keep passwords and tokens out of URLs.

The store checks enabled sources hourly. You can refresh a source manually. If a fetch fails, the last successful catalog stays available. Removing a source leaves installed packages in place. Changing the repository, branch or directory creates a new source identity, so existing installations never silently follow a different feed.

## Add a package

Create a directory with `extension.json`. Set `schemaVersion` to 1 and match `name` to the npm package name. Use `title`, `publisher`, `description`, `category` and `tags` for discovery. An optional `homepage` must use HTTPS. Optional `icon` and `preview` paths refer to PNG, JPEG or WebP files in the package folder. The limits are 32,768 bytes per icon and 196,608 bytes per preview.

**Ready-to-run folder.** Put `package.json`, the JavaScript entry point, bundled dependencies and other required files beside the descriptor. Omit `versions`. T3 reads the version from the package and packs regular files in that folder, excluding the descriptor and nested extension folders. Keep unrelated files and secrets outside it.

**Versioned archives.** Run `npm pack --ignore-scripts` in your package and put the resulting archive in the catalog folder. Use `shasum -a 256` to get its optional SHA-256 checksum. Add one entry per release. Check that Git tracks each archive, especially if your project ignores `*.tgz` files.

```json
{
  "schemaVersion": 1,
  "name": "@your-team/dashboard",
  "title": "Dashboard",
  "category": "Productivity",
  "tags": ["dashboard", "reports"],
  "versions": [
    {
      "version": "1.0.0",
      "archive": "your-team-dashboard-1.0.0.tgz",
      "changelog": "First release"
    }
  ]
}
```

All paths must stay inside the package folder. Symlinks and submodules cannot supply files. T3 reads Git objects without checking out the repository or running package scripts. Permissions come from the actual package manifest. Push a new version to publish an update.

## Choose a source

Private search keeps search terms off npm. Turn on **Include npm** to send a query to the public registry. Filter by repository, category, tag and installation status. Review the repository and commit before installing. If the catalog changes during review, refresh the selection.

Only one source of a named package can be installed at once. Switching sources clears its settings and turns it off in every project and chat. Updates stay tied to the installed source and require fresh approval. Enable the package in the intended project after installation.
