import {defineConfig} from 'sanity'
import {structureTool} from 'sanity/structure'
import {visionTool} from '@sanity/vision'
import {schemaTypes} from './schemaTypes'
import {structure} from './structure'
import {CreateReportAction} from './actions/createReport'

export default defineConfig({
  name: 'default',
  title: 'IAAA',

  projectId: 'jh3pdn6m',
  dataset: process.env.SANITY_STUDIO_DATASET || 'production',

  plugins: [structureTool({structure}), visionTool()],

  document: {
    actions: (prev, {schemaType}) => {
      // Invites must stay drafts (see schemaTypes/documents/memberInvite.ts).
      if (schemaType === 'memberInvite') return prev.filter(({action}) => action !== 'publish')
      // Administrators only; the website checks the role again (see actions/createReport.tsx).
      if (schemaType === 'event') return [...prev, CreateReportAction]
      return prev
    },
  },

  schema: {
    types: schemaTypes,
    templates: (templates) => templates.filter(({schemaType}) => schemaType !== 'siteSettings'),
  },
})
