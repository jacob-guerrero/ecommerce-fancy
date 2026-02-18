import {
  HIDDEN_PRODUCT_TAG,
  SHOPIFY_GRAPHQL_API_ENDPOINT,
  TAGS,
} from "lib/constants";
import { isShopifyError } from "lib/type-guards";
import { ensureStartsWith } from "lib/utils";
import { revalidateTag } from "next/cache";
import { cookies, headers } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import {
  addToCartMutation,
  editCartItemsMutation,
  removeFromCartMutation,
} from "./mutations/cart";
import { getPageQuery, getPagesQuery } from "./queries/page";
import {
  Cart,
  Collection,
  Connection,
  Image,
  Menu,
  Page,
  Product,
  ShopifyAddToCartOperation,
  ShopifyCart,
  ShopifyCollection,
  ShopifyPageOperation,
  ShopifyPagesOperation,
  ShopifyProduct,
  ShopifyRemoveFromCartOperation,
  ShopifyUpdateCartOperation,
} from "./types";

const domain = process.env.SHOPIFY_STORE_DOMAIN
  ? ensureStartsWith(process.env.SHOPIFY_STORE_DOMAIN, "https://")
  : "";
const endpoint = domain ? `${domain}${SHOPIFY_GRAPHQL_API_ENDPOINT}` : "";
const key = process.env.SHOPIFY_STOREFRONT_ACCESS_TOKEN!;

type ExtractVariables<T> = T extends { variables: object }
  ? T["variables"]
  : never;

export async function shopifyFetch<T>({
  headers,
  query,
  variables,
}: {
  headers?: HeadersInit;
  query: string;
  variables?: ExtractVariables<T>;
}): Promise<{ status: number; body: T } | never> {
  try {
    if (!endpoint) {
      throw new Error("SHOPIFY_STORE_DOMAIN environment variable is not set");
    }

    const result = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Storefront-Access-Token": key,
        ...headers,
      },
      body: JSON.stringify({
        ...(query && { query }),
        ...(variables && { variables }),
      }),
    });

    const body = await result.json();

    if (body.errors) {
      throw body.errors[0];
    }

    return {
      status: result.status,
      body,
    };
  } catch (e) {
    if (isShopifyError(e)) {
      throw {
        cause: e.cause?.toString() || "unknown",
        status: e.status || 500,
        message: e.message,
        query,
      };
    }

    throw {
      error: e,
      query,
    };
  }
}

const removeEdgesAndNodes = <T>(array: Connection<T>): T[] => {
  return array.edges.map((edge) => edge?.node);
};

const reshapeCart = (cart: ShopifyCart): Cart => {
  if (!cart.cost?.totalTaxAmount) {
    cart.cost.totalTaxAmount = {
      amount: "0.0",
      currencyCode: cart.cost.totalAmount.currencyCode,
    };
  }

  return {
    ...cart,
    lines: removeEdgesAndNodes(cart.lines),
  };
};

const reshapeCollection = (
  collection: ShopifyCollection,
): Collection | undefined => {
  if (!collection) {
    return undefined;
  }

  return {
    ...collection,
    path: `/search/${collection.handle}`,
  };
};

const reshapeCollections = (collections: ShopifyCollection[]) => {
  const reshapedCollections = [];

  for (const collection of collections) {
    if (collection) {
      const reshapedCollection = reshapeCollection(collection);

      if (reshapedCollection) {
        reshapedCollections.push(reshapedCollection);
      }
    }
  }

  return reshapedCollections;
};

const reshapeImages = (images: Connection<Image>, productTitle: string) => {
  const flattened = removeEdgesAndNodes(images);

  return flattened.map((image) => {
    const filename = image.url.match(/.*\/(.*)\..*/)?.[1];
    return {
      ...image,
      altText: image.altText || `${productTitle} - ${filename}`,
    };
  });
};

const reshapeProduct = (
  product: ShopifyProduct,
  filterHiddenProducts: boolean = true,
) => {
  if (
    !product ||
    (filterHiddenProducts && product.tags.includes(HIDDEN_PRODUCT_TAG))
  ) {
    return undefined;
  }

  const { images, variants, ...rest } = product;

  return {
    ...rest,
    images: reshapeImages(images, product.title),
    variants: removeEdgesAndNodes(variants),
  };
};

const reshapeProducts = (products: ShopifyProduct[]) => {
  const reshapedProducts = [];

  for (const product of products) {
    if (product) {
      const reshapedProduct = reshapeProduct(product);

      if (reshapedProduct) {
        reshapedProducts.push(reshapedProduct);
      }
    }
  }

  return reshapedProducts;
};

export async function createCart(): Promise<Cart> {
  return {
    id: "mock-cart-id",
    checkoutUrl: "",
    cost: {
      subtotalAmount: { amount: "0", currencyCode: "COP" },
      totalAmount: { amount: "0", currencyCode: "COP" },
      totalTaxAmount: { amount: "0", currencyCode: "COP" },
    },
    lines: [],
    totalQuantity: 0,
  };
}

export async function addToCart(
  lines: { merchandiseId: string; quantity: number }[],
): Promise<Cart> {
  const cartId = (await cookies()).get("cartId")?.value!;
  const res = await shopifyFetch<ShopifyAddToCartOperation>({
    query: addToCartMutation,
    variables: {
      cartId,
      lines,
    },
  });
  return reshapeCart(res.body.data.cartLinesAdd.cart);
}

export async function removeFromCart(lineIds: string[]): Promise<Cart> {
  const cartId = (await cookies()).get("cartId")?.value!;
  const res = await shopifyFetch<ShopifyRemoveFromCartOperation>({
    query: removeFromCartMutation,
    variables: {
      cartId,
      lineIds,
    },
  });

  return reshapeCart(res.body.data.cartLinesRemove.cart);
}

export async function updateCart(
  lines: { id: string; merchandiseId: string; quantity: number }[],
): Promise<Cart> {
  const cartId = (await cookies()).get("cartId")?.value!;
  const res = await shopifyFetch<ShopifyUpdateCartOperation>({
    query: editCartItemsMutation,
    variables: {
      cartId,
      lines,
    },
  });

  return reshapeCart(res.body.data.cartLinesUpdate.cart);
}

export async function getCart(): Promise<Cart | undefined> {
  return undefined;
}

export async function getCollection(
  handle: string,
): Promise<Collection | undefined> {
  return {
    handle: handle,
    title: handle.charAt(0).toUpperCase() + handle.slice(1),
    description: `Productos de ${handle}`,
    seo: { title: handle, description: handle },
    path: `/search/${handle}`,
    updatedAt: new Date().toISOString(),
  };
}

export async function getCollectionProducts({
  collection,
  reverse,
  sortKey,
}: {
  collection: string;
  reverse?: boolean;
  sortKey?: string;
}): Promise<Product[]> {
  return await getProducts({});
}

export async function getCollections(): Promise<Collection[]> {
  return [
    {
      handle: "",
      title: "Todos",
      description: "Todos los productos",
      seo: { title: "Todos", description: "Todos los productos" },
      path: "/search",
      updatedAt: new Date().toISOString(),
    },
    {
      handle: "calzado",
      title: "Calzado",
      description: "Zapatos deportivos",
      seo: { title: "Calzado", description: "Zapatos deportivos" },
      path: "/search/calzado",
      updatedAt: new Date().toISOString(),
    },
  ];
}

export async function getMenu(handle: string): Promise<Menu[]> {
  return [
    { title: "Inicio", path: "/" },
    { title: "Calzado", path: "/search/calzado" },
    { title: "Ropa Sport", path: "/search/ropa" },
    { title: "Accesorios", path: "/search/accesorios" },
  ];
}

export async function getPage(handle: string): Promise<Page> {
  const res = await shopifyFetch<ShopifyPageOperation>({
    query: getPageQuery,
    variables: { handle },
  });

  return res.body.data.pageByHandle;
}

export async function getPages(): Promise<Page[]> {
  const res = await shopifyFetch<ShopifyPagesOperation>({
    query: getPagesQuery,
  });

  return removeEdgesAndNodes(res.body.data.pages);
}

export async function getProduct(handle: string): Promise<Product | undefined> {
  const products = await getProducts({});
  return products.find(p => p.handle === handle);
}

export async function getProductRecommendations(
  productId: string,
): Promise<Product[]> {
  return await getProducts({});
}

export async function getProducts({
  query,
  reverse,
  sortKey,
}: {
  query?: string;
  reverse?: boolean;
  sortKey?: string;
}): Promise<Product[]> {
  return [
  {
    id: "1",
    handle: "acme-geometric-circles-t-shirt",
    availableForSale: true,
    title: "Camiseta Geometric Circles",
    description: "Nuestra camiseta técnica con diseño geométrico, ideal para entrenamiento.",
    descriptionHtml: "<p>Esta camiseta de edición limitada combina arte y rendimiento. Fabricada con poliéster reciclado, ofrece una transpirabilidad superior para el clima de Pasto.</p><ul><li>60% Algodón, 40% Poliéster</li><li>Costuras reforzadas</li><li>Secado rápido</li></ul>",
    options: [
      { id: "opt-color", name: "Color", values: ["White", "Black"] },
      { id: "opt-size", name: "Size", values: ["S", "M", "L", "XL"] }
    ],
    priceRange: {
      maxVariantPrice: { amount: "115000", currencyCode: "COP" },
      minVariantPrice: { amount: "115000", currencyCode: "COP" },
    },
    featuredImage: {
      url: "https://demo.vercel.store/_next/image?url=https%3A%2F%2Fcdn.shopify.com%2Fs%2Ffiles%2F1%2F0754%2F3727%2F7491%2Ffiles%2Ft-shirt-1.png&w=1080&q=75",
      altText: "Geometric Circles T-Shirt Front",
      width: 1080,
      height: 1080,
    },
    images: [
      {
        url: "https://demo.vercel.store/_next/image?url=https%3A%2F%2Fcdn.shopify.com%2Fs%2Ffiles%2F1%2F0754%2F3727%2F7491%2Ffiles%2Ft-shirt-1.png&w=1080&q=75",
        altText: "Geometric Circles White",
        width: 1080,
        height: 1080,
      },
      {
        url: "https://demo.vercel.store/_next/image?url=https%3A%2F%2Fcdn.shopify.com%2Fs%2Ffiles%2F1%2F0754%2F3727%2F7491%2Ffiles%2Ft-shirt-2.png&w=1080&q=75",
        altText: "Geometric Circles Black",
        width: 1080,
        height: 1080,
      }
    ],
    variants: [
      {
        id: "v1",
        title: "White / M",
        availableForSale: true,
        selectedOptions: [{ name: "Color", value: "White" }, { name: "Size", value: "M" }],
        price: { amount: "115000", currencyCode: "COP" },
      },
      {
        id: "v2",
        title: "Black / M",
        availableForSale: true,
        selectedOptions: [{ name: "Color", value: "Black" }, { name: "Size", value: "M" }],
        price: { amount: "115000", currencyCode: "COP" },
      }
    ],
    tags: ["novedad", "famosos"],
    seo: { title: "Camiseta Geometric Circles", description: "Ropa deportiva premium en Colombia" },
    updatedAt: "2026-02-18T00:00:00Z",
  },
  {
    id: "2",
    handle: "acme-drawstring-bag",
    availableForSale: true,
    title: "Tula Sport Drawstring",
    description: "La bolsa perfecta para llevar tus implementos de gimnasio.",
    descriptionHtml: "<p>Ligera, duradera y elegante. El diseño minimalista permite llevar lo esencial sin peso extra.</p>",
    options: [{ id: "opt-bag-color", name: "Color", values: ["Black", "White"] }],
    priceRange: {
      maxVariantPrice: { amount: "55000", currencyCode: "COP" },
      minVariantPrice: { amount: "55000", currencyCode: "COP" },
    },
    featuredImage: {
      url: "https://demo.vercel.store/_next/image?url=https%3A%2F%2Fcdn.shopify.com%2Fs%2Ffiles%2F1%2F0754%2F3727%2F7491%2Ffiles%2Fbag-1-dark.png&w=1080&q=75",
      altText: "Drawstring Bag Dark",
      width: 1080,
      height: 1080,
    },
    images: [
      {
        url: "https://demo.vercel.store/_next/image?url=https%3A%2F%2Fcdn.shopify.com%2Fs%2Ffiles%2F1%2F0754%2F3727%2F7491%2Ffiles%2Fbag-1-dark.png&w=1080&q=75",
        altText: "Drawstring Bag Dark",
        width: 1080,
        height: 1080,
      },
      {
        url: "https://demo.vercel.store/_next/image?url=https%3A%2F%2Fcdn.shopify.com%2Fs%2Ffiles%2F1%2F0754%2F3727%2F7491%2Ffiles%2Fbag-1-light.png&w=1080&q=75",
        altText: "Drawstring Bag Light",
        width: 1080,
        height: 1080,
      }
    ],
    variants: [
      {
        id: "v3",
        title: "Black",
        availableForSale: true,
        selectedOptions: [{ name: "Color", value: "Black" }],
        price: { amount: "55000", currencyCode: "COP" },
      }
    ],
    tags: ["accesorios"],
    seo: { title: "Tula Sport Drawstring", description: "Accesorios para deportistas" },
    updatedAt: "2026-02-18T00:00:00Z",
  },
  {
    id: "3",
    handle: "acme-cup",
    availableForSale: true,
    title: "Mug Térmico Sport Shop",
    description: "Mantiene tus bebidas calientes o frías mientras viajas al entrenamiento.",
    descriptionHtml: "<p>Acero inoxidable de doble pared. 12oz de capacidad para tu café o hidratación.</p>",
    options: [{ id: "opt-cup-color", name: "Color", values: ["Black", "White"] }],
    priceRange: {
      maxVariantPrice: { amount: "45000", currencyCode: "COP" },
      minVariantPrice: { amount: "45000", currencyCode: "COP" },
    },
    featuredImage: {
      url: "https://demo.vercel.store/_next/image?url=https%3A%2F%2Fcdn.shopify.com%2Fs%2Ffiles%2F1%2F0754%2F3727%2F7491%2Ffiles%2Fcup-black.png&w=1080&q=75",
      altText: "Mug Black",
      width: 1080,
      height: 1080,
    },
    images: [
      {
        url: "https://demo.vercel.store/_next/image?url=https%3A%2F%2Fcdn.shopify.com%2Fs%2Ffiles%2F1%2F0754%2F3727%2F7491%2Ffiles%2Fcup-black.png&w=1080&q=75",
        altText: "Mug Black",
        width: 1080,
        height: 1080,
      },
      {
        url: "https://demo.vercel.store/_next/image?url=https%3A%2F%2Fcdn.shopify.com%2Fs%2Ffiles%2F1%2F0754%2F3727%2F7491%2Ffiles%2Fcup-white.png&w=1080&q=75",
        altText: "Mug White",
        width: 1080,
        height: 1080,
      }
    ],
    variants: [
      {
        id: "v4",
        title: "Black",
        availableForSale: true,
        selectedOptions: [{ name: "Color", value: "Black" }],
        price: { amount: "45000", currencyCode: "COP" },
      }
    ],
    tags: ["lifestyle"],
    seo: { title: "Mug Térmico Sport Shop", description: "Hidratación para deportistas" },
    updatedAt: "2026-02-18T00:00:00Z",
  }
];
}

// This is called from `app/api/revalidate.ts` so providers can control revalidation logic.
export async function revalidate(req: NextRequest): Promise<NextResponse> {
  // We always need to respond with a 200 status code to Shopify,
  // otherwise it will continue to retry the request.
  const collectionWebhooks = [
    "collections/create",
    "collections/delete",
    "collections/update",
  ];
  const productWebhooks = [
    "products/create",
    "products/delete",
    "products/update",
  ];
  const topic = (await headers()).get("x-shopify-topic") || "unknown";
  const secret = req.nextUrl.searchParams.get("secret");
  const isCollectionUpdate = collectionWebhooks.includes(topic);
  const isProductUpdate = productWebhooks.includes(topic);

  if (!secret || secret !== process.env.SHOPIFY_REVALIDATION_SECRET) {
    console.error("Invalid revalidation secret.");
    return NextResponse.json({ status: 401 });
  }

  if (!isCollectionUpdate && !isProductUpdate) {
    // We don't need to revalidate anything for any other topics.
    return NextResponse.json({ status: 200 });
  }

  if (isCollectionUpdate) {
    revalidateTag(TAGS.collections, "seconds");
  }

  if (isProductUpdate) {
    revalidateTag(TAGS.products, "seconds");
  }

  return NextResponse.json({ status: 200, revalidated: true, now: Date.now() });
}
