import swaggerJsdoc from 'swagger-jsdoc';

// Swagger's "Try it out" fires at whichever server is selected here. Listing only localhost
// means the hosted /api-docs sends every request to the reader's own machine, which silently
// fails for anyone using the deployed docs.
//
// RENDER_EXTERNAL_URL is injected automatically by Render, so the deployed docs point at
// themselves with no configuration. PUBLIC_BASE_URL overrides it for any other host.
const publicBaseUrl = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL;

const servers = [];
if (publicBaseUrl) {
  servers.push({ url: publicBaseUrl.replace(/\/+$/, ''), description: 'Deployed server' });
}
servers.push({
  url: `http://localhost:${process.env.PORT || 3000}`,
  description: 'Local development',
});

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Fidha API',
      version: '1.0.0',
      description:
        'Paid audio/video calling platform. Users spend wallet credits to call service providers, billed per completed minute.',
    },
    servers,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
    },
  },
  apis: ['./src/routes/*.js'],
};

const swaggerSpec = swaggerJsdoc(options);
export default swaggerSpec;
